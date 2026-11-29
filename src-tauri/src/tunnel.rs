use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use anyhow::{anyhow, Result};
use russh::*;
use russh::client::{self, Msg};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{oneshot, Mutex};

use crate::connect::ConnectSecurity;
use crate::hostverify::{HostKeyVerifier, VerifyingHandler};
use crate::jump::JumpHop;
use crate::ssh::{AuthContext, CloseReason, SshAuth};
use tauri::Emitter;

// ── State ─────────────────────────────────────────────────────────────────────

pub struct TunnelHandle {
    pub stop_tx: oneshot::Sender<()>,
}

pub struct TunnelState {
    pub tunnels: Mutex<HashMap<String, TunnelHandle>>,
}

impl TunnelState {
    pub fn new() -> Self {
        Self { tunnels: Mutex::new(HashMap::new()) }
    }
}

/// Sent on `tunnel-closed` when a tunnel ends without being asked to.
///
/// One channel for every tunnel, the id in the payload, since the panel
/// listens for all of them at once. A stop the user asked for sends
/// nothing: `tunnel_stop` already took the entry and the panel already
/// knows.
#[derive(Clone, Debug, serde::Serialize)]
pub struct TunnelClosed {
    pub pf_id: String,
    pub reason: CloseReason,
}

/// How often a tunnel task looks at its session to see whether it is
/// still there. Nothing calls back when a keepalive runs out; the handle
/// just reports closed from then on.
const LIVENESS_TICK: Duration = Duration::from_secs(2);

/// The end of a tunnel that died on its own: the entry goes, so the rule
/// can be started again, and the panel is told.
async fn report_dropped(state: &TunnelState, sec: &ConnectSecurity, pf_id: String) {
    state.tunnels.lock().await.remove(&pf_id);
    let _ = sec.app.emit("tunnel-closed", TunnelClosed { pf_id, reason: CloseReason::Dropped });
}

// ── Auth / params ─────────────────────────────────────────────────────────────

pub enum TunnelKind {
    Local   { local_port: u32, dest_host: String, dest_port: u32 },
    Remote  { remote_port: u32, dest_host: String, dest_port: u32 },
    /// `login` is the username and password a SOCKS client must give, if any.
    Dynamic { local_port: u32, login: Option<(String, String)> },
}

pub struct TunnelParams {
    pub kind: TunnelKind,
    pub bind_address: String,
    pub ssh_host: String,
    pub ssh_port: u16,
    pub ssh_username: String,
    pub auth: SshAuth,
    pub sec: ConnectSecurity,
    pub keepalive_secs: u32,
    /// Jump hosts to reach the SSH host through, outermost first.
    pub jumps: Vec<JumpHop>,
    /// The ProxyCommand to dial with.
    pub proxy: Option<crate::proxycmd::ProxyCommand>,
}

struct TunnelBase {
    bind_address: String,
    ssh_host: String,
    ssh_port: u16,
    ssh_username: String,
    auth: SshAuth,
    sec: ConnectSecurity,
    keepalive_secs: u32,
    jumps: Vec<JumpHop>,
    proxy: Option<crate::proxycmd::ProxyCommand>,
}

// ── Handlers ──────────────────────────────────────────────────────────────────

struct RemoteForwardHandler {
    v: HostKeyVerifier,
    dest_host: String,
    dest_port: u32,
}

impl client::Handler for RemoteForwardHandler {
    type Error = russh::Error;

    async fn check_server_key(&mut self, key: &russh::keys::PublicKeyOrCertificate) -> Result<bool, Self::Error> {
        Ok(self.v.verify_offer(key).await)
    }

    /// Someone connected to the port the server listens on for us. Only
    /// accepted once the local end is reached, so a destination that is not
    /// up is a refusal the far side sees, not a channel that closes at once.
    async fn server_channel_open_forwarded_tcpip(
        &mut self,
        channel: Channel<Msg>,
        _connected_address: &str,
        _connected_port: u32,
        _originator_address: &str,
        _originator_port: u32,
        reply: client::ChannelOpenHandle,
        _session: &mut client::Session,
    ) -> Result<(), Self::Error> {
        let dh = self.dest_host.clone();
        let dp = self.dest_port;
        tokio::spawn(async move {
            match TcpStream::connect(format!("{}:{}", dh, dp)).await {
                Ok(stream) => {
                    reply.accept().await;
                    proxy_channel(stream, channel).await;
                }
                Err(_) => reply.reject(russh::ChannelOpenFailure::ConnectFailed).await,
            }
        });
        Ok(())
    }

    /// A tunnel's connection never forwards the agent.
    async fn server_channel_open_agent_forward(
        &mut self,
        _channel: Channel<Msg>,
        reply: client::ChannelOpenHandle,
        _session: &mut client::Session,
    ) -> Result<(), Self::Error> {
        crate::hostverify::refuse(reply).await
    }

    /// Nor X11.
    async fn server_channel_open_x11(
        &mut self,
        _channel: Channel<Msg>,
        _originator_address: &str,
        _originator_port: u32,
        reply: client::ChannelOpenHandle,
        _session: &mut client::Session,
    ) -> Result<(), Self::Error> {
        crate::hostverify::refuse(reply).await
    }

    crate::refuse_unasked_channels!();
}

// ── SSH connect helpers ───────────────────────────────────────────────────────

async fn authenticate_handle<H: client::Handler>(
    handle: &mut client::Handle<H>,
    base: &TunnelBase,
) -> Result<()> {
    let ctx = AuthContext::new(base.sec.clone(), &base.ssh_username).with_host(&base.ssh_host);
    crate::ssh::authenticate(handle, &base.auth, &ctx).await
}

async fn transport_for(base: &TunnelBase) -> Result<crate::jump::BoxedTransport> {
    crate::jump::open_transport(
        &base.jumps,
        &base.ssh_host,
        base.ssh_port,
        base.proxy.as_ref(),
        &base.sec,
        crate::ssh::keepalive_interval(base.keepalive_secs),
    )
    .await
}

fn tunnel_verifier(base: &TunnelBase) -> HostKeyVerifier {
    HostKeyVerifier::new(
        base.sec.clone(),
        &base.ssh_host,
        base.ssh_port,
        Some(base.ssh_username.clone()),
    )
}

/// Opens an authenticated connection for a tunnel.
///
/// The two callers differ only in the handler they want on the far end, so that
/// is the only thing they pass: a plain forward just verifies the host key, a
/// remote forward also has to answer the channels the server opens back.
async fn connect_tunnel<H>(
    base: &TunnelBase,
    handler: impl FnOnce(HostKeyVerifier) -> H,
) -> Result<client::Handle<H>>
where
    H: client::Handler + Send + 'static,
    H::Error: Into<anyhow::Error>,
{
    // A tunnel can sit idle for hours between uses, so keepalives matter more
    // here than anywhere else.
    let config = client::Config {
        keepalive_interval: crate::ssh::keepalive_interval(base.keepalive_secs),
        ..Default::default()
    };
    let transport = transport_for(base).await?;
    let mut handle =
        crate::ssh::connect_verified(config, transport, tunnel_verifier(base), handler).await?;
    authenticate_handle(&mut handle, base).await?;
    Ok(handle)
}

// ── Proxy ─────────────────────────────────────────────────────────────────────

/// Relays a channel to a local stream, both ways, until both sides are done.
/// A TCP connection for a tunnel; X11 forwarding hands it a display's socket.
///
/// Each direction ends on its own. A client that sends a request and then
/// shuts down its write side is still waiting for the answer, so an EOF from
/// the local side is passed on as the channel's EOF and the server's data is
/// still relayed until it, too, is done.
pub(crate) async fn proxy_channel<S: AsyncRead + AsyncWrite + Unpin>(stream: S, mut channel: Channel<Msg>) {
    let (mut r, mut w) = tokio::io::split(stream);
    let mut buf = vec![0u8; 32768];
    let mut local_open = true;
    let mut remote_open = true;
    loop {
        tokio::select! {
            n = r.read(&mut buf), if local_open => match n {
                Ok(0) | Err(_) => {
                    let _ = channel.eof().await;
                    local_open = false;
                    if !remote_open { break; }
                }
                Ok(n) => { if channel.data(&buf[..n]).await.is_err() { break; } }
            },
            msg = channel.wait() => match msg {
                Some(ChannelMsg::Data { ref data }) => {
                    if w.write_all(data.as_ref()).await.is_err() { break; }
                }
                Some(ChannelMsg::Eof) => {
                    let _ = w.shutdown().await;
                    remote_open = false;
                    if !local_open { break; }
                }
                Some(ChannelMsg::Close) | None => break,
                _ => {}
            },
        }
    }
    let _ = channel.close().await;
}

// ── Tunnel starters ───────────────────────────────────────────────────────────

pub async fn start_tunnel(pf_id: String, params: TunnelParams, state: Arc<TunnelState>) -> Result<()> {
    let TunnelParams { kind, bind_address, ssh_host, ssh_port, ssh_username, auth, sec, keepalive_secs, jumps, proxy } = params;
    let base = TunnelBase { bind_address, ssh_host, ssh_port, ssh_username, auth, sec, keepalive_secs, jumps, proxy };
    match kind {
        TunnelKind::Local { local_port, dest_host, dest_port } =>
            local_tunnel(pf_id, base, local_port, dest_host, dest_port, state).await,
        TunnelKind::Remote { remote_port, dest_host, dest_port } =>
            remote_tunnel(pf_id, base, remote_port, dest_host, dest_port, state).await,
        TunnelKind::Dynamic { local_port, login } =>
            dynamic_tunnel(pf_id, base, local_port, login, state).await,
    }
}

// ── Listening tunnels (-L and -D) ─────────────────────────────────────────────

/// A shared SSH connection that accepted connections open channels on.
///
/// No lock around it: every method used here takes `&self`, and a lock held
/// across `channel_open_direct_tcpip` queued each new connection behind the
/// one before it, and the liveness tick and a stop behind both.
type SharedHandle = Arc<client::Handle<VerifyingHandler>>;

/// Binds a local port and serves every connection that arrives on it.
///
/// Local and dynamic forwarding are the same tunnel with different opinions
/// about where a connection is going: a local forward is told at setup time, a
/// dynamic one asks the client each time over SOCKS5. Everything around that
/// question is identical, and was written out twice, down to the biased select
/// that lets a stop win a race against an incoming connection.
///
/// `serve` is spawned per connection and owns the stream from there.
async fn accept_loop<F, Fut>(
    pf_id: String,
    base: TunnelBase,
    local_port: u32,
    state: Arc<TunnelState>,
    serve: F,
) -> Result<()>
where
    F: Fn(TcpStream, SharedHandle) -> Fut + Send + Sync + 'static,
    Fut: std::future::Future<Output = ()> + Send + 'static,
{
    let handle: SharedHandle =
        Arc::new(connect_tunnel(&base, VerifyingHandler::new).await?);
    let listener = TcpListener::bind(format!("{}:{}", base.bind_address, local_port)).await?;
    let (stop_tx, stop_rx) = oneshot::channel::<()>();

    state.tunnels.lock().await.insert(pf_id.clone(), TunnelHandle { stop_tx });

    tokio::spawn(async move {
        let mut stop_rx = stop_rx;
        let mut tick = tokio::time::interval(LIVENESS_TICK);
        let mut dropped = false;
        loop {
            tokio::select! {
                // Stopping beats accepting, so a tunnel torn down while
                // connections are arriving does not serve one more.
                biased;
                _ = &mut stop_rx => break,
                _ = tick.tick() => {
                    if handle.is_closed() {
                        dropped = true;
                        break;
                    }
                }
                res = listener.accept() => match res {
                    Err(_) => { dropped = true; break; }
                    Ok((stream, _)) => {
                        tokio::spawn(serve(stream, Arc::clone(&handle)));
                    }
                },
            }
        }
        let _ = handle.disconnect(Disconnect::ByApplication, "", "en").await;
        if dropped {
            report_dropped(&state, &base.sec, pf_id).await;
        }
    });

    Ok(())
}

async fn local_tunnel(
    pf_id: String,
    base: TunnelBase,
    local_port: u32,
    dest_host: String,
    dest_port: u32,
    state: Arc<TunnelState>,
) -> Result<()> {
    accept_loop(pf_id, base, local_port, state, move |stream, handle| {
        let dest_host = dest_host.clone();
        async move {
            let ch = handle
                .channel_open_direct_tcpip(&dest_host, dest_port, "127.0.0.1", 0)
                .await;
            if let Ok(ch) = ch {
                proxy_channel(stream, ch).await;
            }
        }
    })
    .await
}

// ── Remote (-R) ───────────────────────────────────────────────────────────────

async fn remote_tunnel(
    pf_id: String,
    base: TunnelBase,
    remote_port: u32,
    dest_host: String,
    dest_port: u32,
    state: Arc<TunnelState>,
) -> Result<()> {
    let handle = connect_tunnel(&base, |v| RemoteForwardHandler { v, dest_host, dest_port }).await?;
    handle.tcpip_forward(base.bind_address.clone(), remote_port).await
        .map_err(|e| anyhow!("tcpip_forward failed: {:?}", e))?;

    let (stop_tx, stop_rx) = oneshot::channel::<()>();
    state.tunnels.lock().await.insert(pf_id.clone(), TunnelHandle { stop_tx });

    tokio::spawn(async move {
        let mut stop_rx = stop_rx;
        let mut tick = tokio::time::interval(LIVENESS_TICK);
        let mut dropped = false;
        loop {
            tokio::select! {
                biased;
                _ = &mut stop_rx => break,
                _ = tick.tick() => {
                    if handle.is_closed() {
                        dropped = true;
                        break;
                    }
                }
            }
        }
        let _ = handle.disconnect(Disconnect::ByApplication, "", "en").await;
        if dropped {
            report_dropped(&state, &base.sec, pf_id).await;
        }
    });

    Ok(())
}

async fn dynamic_tunnel(
    pf_id: String,
    base: TunnelBase,
    local_port: u32,
    login: Option<(String, String)>,
    state: Arc<TunnelState>,
) -> Result<()> {
    let login = Arc::new(login);
    accept_loop(pf_id, base, local_port, state, move |mut stream, handle| {
        let login = login.clone();
        async move {
            // Where this one is going is the client's to say, and it says so in
            // the handshake rather than at setup time.
            let creds = login.as_ref().as_ref().map(|(username, password)| crate::socks5::Credentials { username, password });
            let Ok((host, port)) = crate::socks5::handshake(&mut stream, creds).await else {
                return;
            };
            let ch = handle
                .channel_open_direct_tcpip(&host, port as u32, "127.0.0.1", 0)
                .await;
            if crate::socks5::reply(&mut stream, ch.is_ok()).await.is_err() {
                return;
            }
            if let Ok(ch) = ch {
                proxy_channel(stream, ch).await;
            }
        }
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Only the payload is testable without a window: the tasks above need
    /// a `ConnectSecurity`, which carries a real `AppHandle`. The liveness
    /// tick itself is checked by hand against the rig, by killing sshd
    /// under a running tunnel.
    #[test]
    fn a_drop_is_sent_with_the_rule_id_and_the_word_the_frontend_matches_on() {
        let json = serde_json::to_string(&TunnelClosed { pf_id: "x".into(), reason: CloseReason::Dropped }).unwrap();
        assert_eq!(json, r#"{"pf_id":"x","reason":"dropped"}"#);
    }
}
