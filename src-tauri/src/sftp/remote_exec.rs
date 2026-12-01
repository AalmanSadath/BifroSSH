//! Running a command on the far end of a session.
//!
//! SFTP moves bytes; everything else a transfer needs from a server is a
//! shell command over a second channel: `tar` for a compressed copy,
//! `sha256sum` for verification, `head` for the beginning of an unfinished
//! file. The quoting, the reading and the failure message are the same
//! whichever of them is being run, so they live here rather than in
//! whichever module happened to need them first.

use anyhow::{anyhow, Context, Result};
use russh::ChannelMsg;

use super::ChannelOpener;
use std::borrow::Cow;

/// How much of a command's output is kept. The commands run here print a
/// line per path at most, so a server sending more than this is not
/// answering the question, and is not allowed to fill this computer's memory.
const MAX_STDOUT: usize = 64 * 1024 * 1024;
/// stderr is kept only to be shown in an error message.
const MAX_STDERR: usize = 64 * 1024;

/// Appends a server's stderr, keeping no more than `MAX_STDERR` of it.
fn push_stderr(stderr: &mut String, data: &[u8]) {
    if stderr.len() < MAX_STDERR {
        let room = MAX_STDERR - stderr.len();
        stderr.push_str(&String::from_utf8_lossy(&data[..data.len().min(room)]));
    }
}

/// A path or a name as a single shell word.
///
/// The command is one string handed to the server's shell, so a directory
/// called `a b` or `don't` has to survive it. Single quotes take
/// everything literally; the only character that needs care is the quote
/// itself, which is closed, escaped and reopened.
pub(crate) fn quote(word: &str) -> String {
    format!("'{}'", word.replace('\'', r"'\''"))
}

/// What a finished exec channel said, if anything went wrong.
pub(super) fn exec_failure(
    what: &str,
    // The program that was run, for the one failure it cannot describe
    // itself: a shell that cannot find it says nothing on stderr.
    tool: &str,
    status: Option<u32>,
    stderr: &str,
) -> Option<anyhow::Error> {
    let code = status?;
    if code == 0 { return None; }
    let said = stderr.trim();
    Some(anyhow!(
        "{what} exited with status {code}{}",
        if said.is_empty() {
            format!(". The host may have no {tool} installed.")
        } else {
            format!(": {said}")
        },
    ))
}

/// Runs a command on the far end and returns its stdout.
pub(crate) async fn run_capture(
    opener: &dyn ChannelOpener,
    tool: &str,
    command: &str,
) -> Result<String> {
    run_capture_with_input(opener, tool, command, None).await
}

/// The same, with `input` written to the command's stdin and then closed:
/// how a password reaches `sudo -S` without being on a command line that
/// anyone on the host could read.
pub(crate) async fn run_capture_with_input(
    opener: &dyn ChannelOpener,
    tool: &str,
    command: &str,
    input: Option<&[u8]>,
) -> Result<String> {
    let mut channel = opener
        .open_session()
        .await
        .with_context(|| format!("Could not open a channel for {tool}"))?;
    channel
        .exec(true, command)
        .await
        .with_context(|| format!("The server refused to run {tool}"))?;
    if let Some(input) = input {
        channel.data(input).await.with_context(|| format!("Could not write to {tool}"))?;
        // Closed after, so nothing on the far end waits for more.
        let _ = channel.eof().await;
    }

    let mut stdout = Vec::new();
    let mut stderr = String::new();
    let mut status = None;
    while let Some(msg) = channel.wait().await {
        match msg {
            ChannelMsg::Data { ref data } => {
                if stdout.len() + data.len() > MAX_STDOUT {
                    let _ = channel.close().await;
                    return Err(anyhow!("{tool} on the server printed more than {} MiB", MAX_STDOUT >> 20));
                }
                stdout.extend_from_slice(data);
            }
            ChannelMsg::ExtendedData { ref data, .. } => push_stderr(&mut stderr, data),
            ChannelMsg::ExitStatus { exit_status } => status = Some(exit_status),
            // Not Eof: the exit status arrives after it, so breaking there
            // loses the reason the command failed.
            ChannelMsg::Close => break,
            _ => {}
        }
    }
    let _ = channel.close().await;
    if let Some(e) = exec_failure(&format!("{tool} on the server"), tool, status, &stderr) {
        return Err(e);
    }
    Ok(String::from_utf8_lossy(&stdout).into_owned())
}

/// Reads what is left of an exec channel: its stderr and its exit status.
pub(super) async fn drain_exec(channel: &mut russh::Channel<russh::client::Msg>) -> (Option<u32>, String) {
    let mut status = None;
    let mut stderr = String::new();
    while let Some(msg) = channel.wait().await {
        match msg {
            ChannelMsg::ExtendedData { ref data, .. } => push_stderr(&mut stderr, data),
            ChannelMsg::ExitStatus { exit_status } => status = Some(exit_status),
            ChannelMsg::Close => break,
            _ => {}
        }
    }
    (status, stderr)
}

/// Paths per `sha256sum` command. Keeps the command line well inside any
/// shell's limit while still costing one round trip for many files.
pub(super) const SHA256_BATCH: usize = 200;

/// The SHA-256 of each of `paths` on the server, keyed by the path as given.
/// One command for up to `SHA256_BATCH` paths; callers that want a cancel
/// checked between batches pass one batch at a time.
pub(super) async fn sha256_paths(opener: &dyn ChannelOpener, paths: &[String]) -> Result<std::collections::HashMap<String, String>> {
    let mut out = std::collections::HashMap::new();
    for batch in paths.chunks(SHA256_BATCH) {
        let command = sha256sum_command(batch.iter().map(String::as_str));
        let said = run_capture(opener, "sha256sum", &command).await?;
        for line in digest_lines(&said) {
            let (path, digest) = line?;
            out.insert(path.into_owned(), digest.to_string());
        }
    }
    Ok(out)
}

/// The command that hashes the given paths, each one quoted, with `--` so a
/// path that starts with a dash is still a path.
pub(super) fn sha256sum_command<'a>(paths: impl IntoIterator<Item = &'a str>) -> String {
    let mut command = String::from("sha256sum --");
    for path in paths {
        command.push(' ');
        command.push_str(&quote(path));
    }
    command
}

/// What `sha256sum` said, one line at a time: the path it was given, and the
/// digest of it.
///
/// The coreutils format is the digest, two spaces, then the path exactly as
/// it was asked about, so what a path means is the caller's business: one
/// caller wants it relative to a transfer root, one relative to a directory
/// it cd'd into, and one wants it as given. Blank lines are skipped; a line
/// in any other shape is the error, because a server that answers something
/// else has not run the command that was asked for.
///
/// A path holding a backslash or a line break is escaped: the line starts
/// with a backslash, and in the path a doubled one stands for a backslash,
/// `\n` for a newline and `\r` for a carriage return. It is unescaped here, so it is the path
/// that was asked about rather than one that matches nothing.
pub(super) fn digest_lines(out: &str) -> impl Iterator<Item = Result<(Cow<'_, str>, &str)>> {
    out.lines().filter_map(|line| {
        let line = line.trim_end_matches('\r');
        if line.is_empty() {
            return None;
        }
        let (escaped, line) = match line.strip_prefix('\\') {
            Some(rest) => (true, rest),
            None => (false, line),
        };
        Some(match line.split_once("  ") {
            Some((digest, path)) if escaped => unescape(path)
                .map(|path| (Cow::Owned(path), digest))
                .ok_or_else(|| anyhow!("Could not read what sha256sum said: {line}")),
            Some((digest, path)) => Ok((Cow::Borrowed(path), digest)),
            None => Err(anyhow!("Could not read what sha256sum said: {line}")),
        })
    })
}

/// Undoes coreutils' escaping of a file name; None for an escape it does
/// not write.
fn unescape(path: &str) -> Option<String> {
    let mut out = String::with_capacity(path.len());
    let mut chars = path.chars();
    while let Some(c) = chars.next() {
        if c != '\\' {
            out.push(c);
            continue;
        }
        out.push(match chars.next()? {
            '\\' => '\\',
            'n' => '\n',
            'r' => '\r',
            _ => return None,
        });
    }
    Some(out)
}
