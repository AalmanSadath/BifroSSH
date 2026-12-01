/**
 * Every call into the Rust side, in one place and typed.
 *
 * The 97 `invoke` sites this replaced each spelled their own command name and
 * their own argument keys, in camelCase, to be matched against Rust's
 * snake_case by Tauri's own conversion at runtime. Nothing checked either
 * half: a misspelled key became a deserialize error the user saw as a failed
 * connect, and a command whose signature changed on the Rust side compiled
 * cleanly on this one.
 *
 * So the strings live here and nowhere else, wrapped in a function whose
 * parameters are the command's parameters. Renaming an argument in Rust now
 * breaks exactly one line, and `tsc` finds it.
 *
 * Grouped to mirror `src-tauri/src/commands/*.rs`, in the same order, so the
 * two files can be read side by side.
 */
import { invoke } from '@tauri-apps/api/core';
import type {
  Launch,
  CertInfo,
  AgentKeyInfo,
  AuthType,
  ClientImportResult,
  ClientScan,
  Codeprint,
  Conflict,
  ConnectRequest,
  ContainerEngine,
  ContainerListing,
  ExportResult,
  FileEntry,
  GeneratedKey,
  HostKeyDecision,
  HostProbe,
  HostSample,
  Identity,
  IdentityInput,
  ImportOptions,
  ImportReport,
  JumpHopParams,
  KeyContent,
  KeyEntry,
  KeystoreStatus,
  KnownHostEntry,
  MergePlan,
  OpenTab,
  PinAttempt,
  PortForwarding,
  QuickConnectRequest,
  Server,
  SftpBookmark,
  ServerInput,
  Settings,
  ScreenOrientation,
  SshConfigImportResult,
  SshConfigScan,
  SystemAppearance,
  TransferKind,
  TransferSummary,
  TreeDiff,
  VaultInitMode,
  VaultStatus,
} from './types';
import type { NamedTheme } from './styles/themes';

// ── servers ──────────────────────────────────────────────────────────────

export const listServers = () => invoke<Server[]>('list_servers');

/** An empty `id` creates; anything else updates in place. */
export const saveServer = (server: ServerInput, password: string | null) =>
  invoke<Server>('save_server', { server, password });

export const getServerPassword = (serverId: string) =>
  invoke<string>('get_server_password', { serverId });

export const deleteServer = (serverId: string) =>
  invoke<void>('delete_server', { serverId });

/** Several hosts, one write. */
export const deleteServers = (serverIds: string[]) =>
  invoke<void>('delete_servers', { serverIds });

/** Several hosts into one group, or none for null; answers with every host. */
export const setServersGroup = (serverIds: string[], group: string | null) =>
  invoke<Server[]>('set_servers_group', { serverIds, group });

/** A tag onto several hosts, or off them; answers with every host. */
export const addServersTag = (serverIds: string[], tag: string) =>
  invoke<Server[]>('add_servers_tag', { serverIds, tag });
export const removeServersTag = (serverIds: string[], tag: string) =>
  invoke<Server[]>('remove_servers_tag', { serverIds, tag });

// ── keys ─────────────────────────────────────────────────────────────────

export const listKeys = () => invoke<KeyEntry[]>('list_keys');

export const importKeyFromPath = (
  name: string,
  path: string,
  passphrase: string | null,
  storeContent: boolean,
) => invoke<KeyEntry>('import_key_from_path', { name, path, passphrase, storeContent });

export const saveKeyFromContent = (
  name: string,
  content: string,
  passphrase: string | null,
  certificate: string | null = null,
) => invoke<KeyEntry>('save_key_from_content', { name, content, passphrase, certificate });

export const generateKey = (algorithm: string, passphrase: string | null) =>
  invoke<GeneratedKey>('generate_key', { algorithm, passphrase });

export const getKeyContent = (keyId: string) =>
  invoke<KeyContent>('get_key_content', { keyId });

export const updateKey = (
  keyId: string,
  name: string,
  content: string,
  passphrase: string | null,
) => invoke<void>('update_key', { keyId, name, content, passphrase });

export const deleteKey = (keyId: string) => invoke<void>('delete_key', { keyId });

/** Returns the key as OpenSSH PEM; the PPK itself is left alone. */
export const convertPpk = (content: string, passphrase: string | null) =>
  invoke<string>('convert_ppk', { content, passphrase });

// ── identities ───────────────────────────────────────────────────────────

export const listIdentities = () => invoke<Identity[]>('list_identities');

export const saveIdentity = (identity: IdentityInput, password: string | null) =>
  invoke<Identity>('save_identity', { identity, password });

export const deleteIdentity = (identityId: string) =>
  invoke<void>('delete_identity', { identityId });

// ── settings ─────────────────────────────────────────────────────────────

export const getSettings = () => invoke<Settings>('get_settings');

export const saveSettings = (settings: Settings) =>
  invoke<void>('save_settings', { settings });

export const listFonts = () => invoke<string[]>('list_fonts');

/** Never fails; a desktop that cannot be asked reports no preference. */
export const systemAppearance = () => invoke<SystemAppearance>('system_appearance');
/** 'linux' | 'windows' | 'macos' | whatever else Rust's env::consts::OS names. */
export const platform = () => invoke<string>('platform');
/** Where the vault, keystore and backups live. Differs by platform. */
export const dataDir = () => invoke<string>('data_dir');
/**
 * The clipboard as text, read by the backend.
 *
 * Only for the paste routes the webview refuses: `navigator.clipboard.readText`
 * needs a user activation and a right click is not one.
 */
export const clipboardReadText = () => invoke<string>('clipboard_read_text');
/** Whether files can be used by path; false on Android until All files access is granted. */
export const storageAccess = () => invoke<boolean>('storage_access');
export const requestStorageAccess = () => invoke<void>('request_storage_access');
/** Android: keeps the process alive in the background while `count` > 0. */
export const androidKeepAlive = (count: number, wakeLock: boolean) =>
  invoke<void>('android_keep_alive', { count, wakeLock });
/** Android: the volume keys step the terminal's text size while on. */
export const androidVolumeKeys = (enabled: boolean) =>
  invoke<void>('android_volume_keys', { enabled });
/** Android: holds the app one way up, or follows the phone. */
export const androidOrientation = (mode: ScreenOrientation) =>
  invoke<void>('android_orientation', { mode });
/** Android: FLAG_SECURE on the window, hiding it from recents and screenshots. */
export const androidSecure = (enabled: boolean) =>
  invoke<void>('android_secure', { enabled });
/** What the app was opened for from outside, taken once. */
export const takeLaunch = () => invoke<Launch | null>('take_launch');
/** A host was connected to, for the launcher shortcuts (Android) or jump list (Windows). */
export const hostUsed = (id: string, label: string) =>
  invoke<void>('host_used', { id, label });
/** Android: asks the launcher to pin the host to the home screen. */
export const androidPinHost = (id: string, label: string) =>
  invoke<void>('android_pin_host', { id, label });
/** Deleted hosts leave the launcher shortcuts and the jump list. */
export const hostsRemoved = (ids: string[]) =>
  invoke<void>('hosts_removed', { ids });

// ── ssh_config import ────────────────────────────────────────────────────

export const scanSshConfig = () => invoke<SshConfigScan>('scan_ssh_config');

export const scanClientExport = (path: string) =>
  invoke<ClientScan>('scan_client_export', { path });

/**
 * Imports the rows at these positions in the file at `path`.
 *
 * `total` is how many hosts the scan found, sent back so the backend can
 * refuse a file that changed under the dialog rather than importing whichever
 * lines now sit at those positions.
 */
export const importClientHosts = (
  path: string,
  picked: number[],
  total: number,
  withPasswords: boolean,
) =>
  invoke<ClientImportResult>('import_client_hosts', {
    path,
    picked,
    total,
    withPasswords,
  });

export const importSshConfigHosts = (aliases: string[]) =>
  invoke<SshConfigImportResult>('import_ssh_config_hosts', { aliases });

// ── export and import ────────────────────────────────────────────────────

export const defaultExportDir = () => invoke<string>('default_export_dir');

export const exportData = (
  path: string,
  passphrase: string,
  includeSecrets: boolean,
  overwrite: boolean,
) => invoke<ExportResult>('export_data', { path, passphrase, includeSecrets, overwrite });

/** Reads the archive and reports what an import would do, changing nothing. */
export const previewImport = (path: string, passphrase: string) =>
  invoke<MergePlan>('preview_import', { path, passphrase });

export const importData = (path: string, passphrase: string, options: ImportOptions) =>
  invoke<ImportReport>('import_data', { path, passphrase, options });

// ── collections ──────────────────────────────────────────────────────────

export const getPortForwardings = () => invoke<PortForwarding[]>('get_port_forwardings');

export const savePortForwardings = (items: PortForwarding[]) =>
  invoke<void>('save_port_forwardings', { items });

export const getCodeprints = () => invoke<Codeprint[]>('get_codeprints');

export const saveCodeprints = (items: Codeprint[]) =>
  invoke<void>('save_codeprints', { items });

export const getSftpBookmarks = () => invoke<SftpBookmark[]>('get_sftp_bookmarks');

export const saveSftpBookmarks = (items: SftpBookmark[]) =>
  invoke<void>('save_sftp_bookmarks', { items });

export const probeHost = (host: string, port: number, timeoutSecs: number) =>
  invoke<HostProbe>('probe_host', { host, port, timeoutSecs });

export const sftpCompareTrees = (
  transferId: string,
  leftSessionId: string | null,
  leftPath: string,
  rightSessionId: string | null,
  rightPath: string,
) => invoke<TreeDiff>('sftp_compare_trees', { transferId, leftSessionId, leftPath, rightSessionId, rightPath });

/**
 * Writes text to a path the user chose. Without `overwrite` a file that is
 * already there is an error rather than something quietly replaced.
 */
export const writeTextFile = (path: string, contents: string, overwrite: boolean) =>
  invoke<void>('write_text_file', { path, contents, overwrite });

/** Puts a certificate on a key, or takes it off with null; answers with the key. */
export const setKeyCertificate = (keyId: string, certificate: string | null) =>
  invoke<KeyEntry>('set_key_certificate', { keyId, certificate });

/** What a key's certificate says, or null when it has none. */
export const inspectKeyCertificate = (keyId: string) =>
  invoke<CertInfo | null>('inspect_key_certificate', { keyId });

/** Whether certificate text is a user certificate for this private key, and what it says. */
export const checkCertificate = (certificate: string, keyPem: string, passphrase: string | null) =>
  invoke<CertInfo>('check_certificate', { certificate, keyPem, passphrase });

/** A text file the user picked, up to 64 MB. */
export const readTextFile = (path: string) => invoke<string>('read_text_file', { path });

export const getOpenTabs = () => invoke<OpenTab[]>('get_open_tabs');

export const saveOpenTabs = (items: OpenTab[]) => invoke<void>('save_open_tabs', { items });

export const getCommandHistory = (serverId: string) =>
  invoke<string[]>('get_command_history', { serverId });

/** Commands run on a host, oldest first. */
export const recordCommands = (serverId: string, commands: string[]) =>
  invoke<void>('record_commands', { serverId, commands });

/** One host's history, or every host's for null. */
export const clearCommandHistory = (serverId: string | null) =>
  invoke<void>('clear_command_history', { serverId });

export const getCustomThemes = () =>
  invoke<Record<string, NamedTheme>>('get_custom_themes');

export const saveCustomThemes = (items: Record<string, NamedTheme>) =>
  invoke<void>('save_custom_themes', { items });

// ── vault and keystore ───────────────────────────────────────────────────

export const vaultStatus = () => invoke<VaultStatus>('vault_status');

export const initializeVault = (mode: VaultInitMode, passphrase: string) =>
  invoke<void>('initialize_vault', { mode, passphrase });

export const generatePassphrase = () => invoke<string>('generate_passphrase');

export const unlockVault = (passphrase: string) =>
  invoke<void>('unlock_vault', { passphrase });

export const keystoreStatus = () => invoke<KeystoreStatus>('keystore_status');
/**
 * Closes the vault: the key is dropped and every command fails until the
 * passphrase is entered again. Refused while no passphrase is set, since the
 * keyring would reopen it without asking.
 */
export const lockVault = () => invoke<void>('lock_vault');

export const setMasterPassphrase = (passphrase: string, alwaysAsk: boolean) =>
  invoke<void>('set_master_passphrase', { passphrase, alwaysAsk });

export const setAlwaysAsk = (alwaysAsk: boolean) =>
  invoke<void>('set_always_ask', { alwaysAsk });

export const removeMasterPassphrase = (passphrase: string) =>
  invoke<void>('remove_master_passphrase', { passphrase });

/** Opens the vault with a fingerprint. False when the prompt was cancelled. */
export const unlockVaultBiometric = () => invoke<boolean>('unlock_vault_biometric');

export const unlockVaultPin = (pin: string) => invoke<PinAttempt>('unlock_vault_pin', { pin });

/** Turns fingerprint unlock on. False when the prompt was cancelled. */
export const enableBiometric = (passphrase: string) =>
  invoke<boolean>('enable_biometric', { passphrase });

export const disableBiometric = () => invoke<void>('disable_biometric');

export const setAppPin = (passphrase: string, pin: string) =>
  invoke<void>('set_app_pin', { passphrase, pin });

export const removeAppPin = () => invoke<void>('remove_app_pin');

// ── host keys and prompts ────────────────────────────────────────────────

export const respondHostKey = (requestId: string, decision: HostKeyDecision) =>
  invoke<void>('respond_host_key', { requestId, decision });

/** `null` responses cancels the prompt, which fails the connection. */
export const respondAuthPrompt = (requestId: string, responses: string[] | null) =>
  invoke<void>('respond_auth_prompt', { requestId, responses });

export const listKnownHosts = () => invoke<KnownHostEntry[]>('list_known_hosts');

export const listAgentKeys = () => invoke<AgentKeyInfo[]>('list_agent_keys');

export const forgetKnownHost = (host: string, port: number) =>
  invoke<void>('forget_known_host', { host, port });

// ── os detection ─────────────────────────────────────────────────────────

/** Returns `UNKNOWN_OS` rather than failing when the host cannot say. */
export const detectServerOs = (
  serverId: string,
  username: string,
  authType: AuthType,
  authValue: string,
  jumps: JumpHopParams[],
) => invoke<string>('detect_server_os', { serverId, username, authType, authValue, jumps });

// ── ssh sessions ─────────────────────────────────────────────────────────

/** Returns the session id the other ssh commands are addressed with. */
export const sshConnect = (request: ConnectRequest) =>
  invoke<string>('ssh_connect', { request });

export const sshConnectQuick = (request: QuickConnectRequest) =>
  invoke<string>('ssh_connect_quick', { request });

/** Bytes as a plain array: a Uint8Array does not survive the bridge intact. */
export const sshSendInput = (sessionId: string, data: number[]) =>
  invoke<void>('ssh_send_input', { sessionId, data });

export const sshResize = (sessionId: string, cols: number, rows: number) =>
  invoke<void>('ssh_resize', { sessionId, cols, rows });

/** Returns whatever the session buffered while no terminal was attached. */
export const sshAttach = (sessionId: string) =>
  invoke<string>('ssh_attach', { sessionId });

/**
 * Holds the session's output until the next `sshAttach`, for a terminal
 * moving between windows. `ssh-held:<id>` follows once it is holding; false
 * means the session has already gone and nothing will.
 */
export const sshHold = (sessionId: string) =>
  invoke<boolean>('ssh_hold', { sessionId });

/** Pings every terminal connection; those that do not answer end as dropped. Returns how many. */
export const sshCheckSessions = () => invoke<number>('ssh_check_sessions');
export const sshDisconnect = (sessionId: string) =>
  invoke<void>('ssh_disconnect', { sessionId });

/** One reading of the host a terminal is on, taken over its own connection. */
export const sshHostStats = (sessionId: string) =>
  invoke<HostSample>('ssh_host_stats', { sessionId });

/** Starts (returning the file's path) or stops logging a session's output. */
export const sshSetLog = (sessionId: string, label: string, on: boolean) =>
  invoke<string | null>('ssh_set_log', { sessionId, label, on });

/** Opens a shell on this machine; answers with its session id. */
export const localShellConnect = (cols: number, rows: number) =>
  invoke<string>('local_shell_connect', { cols, rows });

/** Starts or stops recording a session; answers with the file's path when starting. */
export const sshSetRecording = (
  sessionId: string,
  label: string,
  on: boolean,
  cols: number,
  rows: number,
  screen: string | null,
) => invoke<string | null>('ssh_set_recording', { sessionId, label, on, cols, rows, screen });

/** The folder recordings are written to, as configured or by default. */
export const recordingDir = () => invoke<string>('recording_dir');

/** Opens the file manager on the file's folder with the file selected. */
export const revealFile = (path: string) => invoke<void>('reveal_file', { path });

/** The folder session logs are written to, as configured or by default. */
export const sessionLogDir = () => invoke<string>('session_log_dir');

// ── sftp ─────────────────────────────────────────────────────────────────

export const sftpLocalHome = () => invoke<string>('sftp_local_home');

export const sftpListLocal = (path: string) =>
  invoke<FileEntry[]>('sftp_list_local', { path });

export const sftpConnectRemote = (
  serverId: string,
  username: string,
  authType: AuthType,
  authValue: string,
  connectId: string | null,
  jumps: JumpHopParams[],
) => invoke<string>('sftp_connect_remote', {
  serverId, username, authType, authValue, connectId, jumps,
});

/** Raw bytes for a session, base64: a ZMODEM transfer's. */
export const sshSendBytes = (sessionId: string, data: string) =>
  invoke<void>('ssh_send_bytes', { sessionId, data });

/** A ZMODEM transfer is over: the session's log and recording take output again. */
export const sshTransferDone = (sessionId: string) =>
  invoke<void>('ssh_transfer_done', { sessionId });

/** Creates a file for a received transfer, never over an existing one; returns its path. */
export const localFileCreate = (dir: string, name: string) =>
  invoke<string>('local_file_create', { dir, name });

export const localFileAppend = (path: string, data: string) =>
  invoke<void>('local_file_append', { path, data });

/** Up to `len` bytes from `offset`, base64. */
export const localFileReadChunk = (path: string, offset: number, len: number) =>
  invoke<string>('local_file_read_chunk', { path, offset, len });

export const localFileInfo = (path: string) =>
  invoke<{ size: number; mtime: number }>('local_file_info', { path });

export const localFileRemove = (path: string) =>
  invoke<void>('local_file_remove', { path });

/** Connects the Containers panel to a saved host; returns the connection's id. */
export const containersConnect = (
  serverId: string,
  username: string,
  authType: AuthType,
  authValue: string,
  connectId: string | null,
  jumps: JumpHopParams[],
) => invoke<string>('containers_connect', {
  serverId, username, authType, authValue, connectId, jumps,
});

export const containersList = (connId: string) =>
  invoke<ContainerListing>('containers_list', { connId });

export const containersAction = (
  connId: string,
  engine: ContainerEngine,
  id: string,
  action: 'start' | 'stop' | 'restart',
  /** Root's container: the action runs through sudo. */
  root: boolean,
) => invoke<void>('containers_action', { connId, engine, id, action, root });

/**
 * Turns sudo on for the panel's host, checked first. `password` is not
 * needed where sudo asks for none; it is kept by the backend and never
 * comes back.
 */
export const containersSudoOn = (connId: string, password: string | null) =>
  invoke<void>('containers_sudo_on', { connId, password });

export const containersSudoOff = (connId: string) =>
  invoke<void>('containers_sudo_off', { connId });

export const containersDisconnect = (connId: string) =>
  invoke<void>('containers_disconnect', { connId });

export const sftpGetHome = (sessionId: string) =>
  invoke<string>('sftp_get_home', { sessionId });

export const sftpListRemote = (sessionId: string, path: string) =>
  invoke<FileEntry[]>('sftp_list_remote', { sessionId, path });

/** Whether the session still answers. Asked only after a listing has failed. */
export const sftpProbeRemote = (sessionId: string) =>
  invoke<boolean>('sftp_probe_remote', { sessionId });
export const sftpDisconnectRemote = (sessionId: string) =>
  invoke<void>('sftp_disconnect_remote', { sessionId });

/*
 * Each transfer carries an id the panel minted: progress events name it,
 * and a cancel is sent to it.
 */
export const sftpUpload = (transferId: string, sessionId: string, localPath: string, remoteDir: string, conflict: Conflict) =>
  invoke<TransferSummary>('sftp_upload', { transferId, sessionId, localPath, remoteDir, conflict });

export const sftpDownload = (transferId: string, sessionId: string, remotePath: string, localDir: string, conflict: Conflict) =>
  invoke<TransferSummary>('sftp_download', { transferId, sessionId, remotePath, localDir, conflict });

export const sftpCopyRemoteToRemote = (
  transferId: string,
  srcSessionId: string,
  srcPath: string,
  dstSessionId: string,
  dstDir: string,
  conflict: Conflict,
) => invoke<TransferSummary>('sftp_copy_remote_to_remote', {
  transferId, srcSessionId, srcPath, dstSessionId, dstDir, conflict,
});

/**
 * The files, relative to the item, that a transfer would write over.
 * Asked before the transfer so the user can be asked before anything is.
 */
/**
 * Copies named files of a finished transfer again, over what is there.
 *
 * `rels` come straight out of a summary's `mismatched`, relative to the
 * transfer root, and `destRoot` is that summary's `landed`.
 */
export const sftpRecopy = (
  transferId: string,
  kind: TransferKind,
  srcSessionId: string | null,
  srcPath: string,
  dstSessionId: string | null,
  destRoot: string,
  rels: string[],
) => invoke<TransferSummary>('sftp_recopy', { transferId, kind, srcSessionId, srcPath, dstSessionId, destRoot, rels });

export const sftpConflicts = (
  kind: TransferKind,
  srcSessionId: string | null,
  srcPath: string,
  dstSessionId: string | null,
  dstDir: string,
) => invoke<string[]>('sftp_conflicts', { kind, srcSessionId, srcPath, dstSessionId, dstDir });

/**
 * A remote directory downloaded as one compressed stream and unpacked
 * here, which for a tree of small files is far quicker than a file at a
 * time. Reports progress and cancels like any other transfer.
 */
export const sftpDownloadArchive = (transferId: string, sessionId: string, remotePath: string, localDir: string, intoName: string | null = null) =>
  invoke<TransferSummary>('sftp_download_archive', { transferId, sessionId, remotePath, localDir, intoName });

/** The same upwards: this machine tars, the server unpacks. */
export const sftpUploadArchive = (transferId: string, sessionId: string, localPath: string, remoteDir: string, intoName: string | null = null) =>
  invoke<TransferSummary>('sftp_upload_archive', { transferId, sessionId, localPath, remoteDir, intoName });

/** Between two servers, without the bytes touching this disk. */
export const sftpCopyArchive = (
  transferId: string,
  srcSessionId: string,
  srcPath: string,
  dstSessionId: string,
  dstDir: string,
  intoName: string | null = null,
) => invoke<TransferSummary>('sftp_copy_archive', { transferId, srcSessionId, srcPath, dstSessionId, dstDir, intoName });

/** Stops the named transfer at its next chunk; an id not running is ignored. */
export const sftpCancelTransfer = (transferId: string) => invoke<void>('sftp_cancel_transfer', { transferId });

export const sftpCreateLocalDir = (path: string) =>
  invoke<void>('sftp_create_local_dir', { path });

export const sftpMkdir = (sessionId: string, path: string) =>
  invoke<void>('sftp_mkdir', { sessionId, path });

export const sftpDeleteLocal = (path: string) =>
  invoke<void>('sftp_delete_local', { path });

export const sftpRenameLocal = (oldPath: string, newPath: string) =>
  invoke<void>('sftp_rename_local', { oldPath, newPath });

export const sftpDeleteRemote = (sessionId: string, path: string, isDir: boolean) =>
  invoke<void>('sftp_delete_remote', { sessionId, path, isDir });

export const sftpRenameRemote = (sessionId: string, oldPath: string, newPath: string) =>
  invoke<void>('sftp_rename_remote', { sessionId, oldPath, newPath });

export const sftpOpenLocal = (path: string) =>
  invoke<void>('sftp_open_local', { path });

/**
 * Downloads to a temp copy, opens it with the default application, and
 * uploads it back after every save until the session ends. Progress is
 * reported on `sftp-edit:{sessionId}` as an `EditEvent`.
 */
export const sftpOpenRemote = (sessionId: string, path: string) =>
  invoke<void>('sftp_open_remote', { sessionId, path });

export const sftpSetModeLocal = (path: string, mode: number) =>
  invoke<void>('sftp_set_mode_local', { path, mode });

export const sftpSetModeRemote = (sessionId: string, path: string, mode: number) =>
  invoke<void>('sftp_set_mode_remote', { sessionId, path, mode });

/** chown by name; a number is taken as itself. */
export const sftpSetOwnerLocal = (path: string, user: string, group: string) =>
  invoke<void>('sftp_set_owner_local', { path, user, group });

export const sftpSetOwnerRemote = (sessionId: string, path: string, user: string, group: string) =>
  invoke<void>('sftp_set_owner_remote', { sessionId, path, user, group });

// ── tunnels ──────────────────────────────────────────────────────────────

/**
 * Which ports are required depends on `pfType`, and the backend says so rather
 * than guessing: local and dynamic need `localPort`, local and remote need a
 * destination, remote needs `remotePort`.
 */
export const tunnelStart = (args: {
  pfId: string;
  pfType: PortForwarding['type'];
  bindAddress: string;
  localPort: number | null;
  remotePort: number | null;
  destHost: string | null;
  destPort: number | null;
  serverId: string;
  username: string;
  authType: AuthType;
  authValue: string;
  jumps: JumpHopParams[];
}) => invoke<void>('tunnel_start', args);

export const tunnelStop = (pfId: string) => invoke<void>('tunnel_stop', { pfId });

// ── detached tabs ────────────────────────────────────────────────────────

/** Opens a window for one terminal tab, leaving `payload` for it to collect. */
export const windowDetach = (tabId: string, title: string, payload: string) =>
  invoke<void>('window_detach', { tabId, title, payload });

/** What was left for this tab's next window, once; null when nothing was. */
export const windowTake = (tabId: string) =>
  invoke<string | null>('window_take', { tabId });

/** Leaves `payload` for whoever takes this tab next. */
export const windowStash = (tabId: string, payload: string) =>
  invoke<void>('window_stash', { tabId, payload });

/** Brings a tab's window to the front. */
export const windowFocus = (tabId: string) =>
  invoke<void>('window_focus', { tabId });

// ── origin (src-tauri/src/origin.rs) ─────────────────────────────────────

/** Hands the old origin's localStorage over and moves the window on. */
export const originExport = (entries: [string, string][]) =>
  invoke<void>('origin_export', { entries });

/** The old origin's entries, once, on the launch that moved them. */
export const originImport = () => invoke<[string, string][] | null>('origin_import');

/** Records the move as done, so later launches skip it. */
export const originMoved = () => invoke<void>('origin_moved');
