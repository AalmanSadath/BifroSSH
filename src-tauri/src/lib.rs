mod agent_forward;
#[cfg(target_os = "android")]
mod android;
mod x11_forward;
mod appearance;
mod clipboard;
mod commands;
mod connect;
mod containers;
mod crypto;
mod hostkeys;
mod hoststats;
mod hostverify;
mod importers;
mod jump;
#[cfg(windows)]
mod jumplist;
mod launch;
mod localshell;
mod netwatch;
mod origin;
mod keyring;
mod keystore;
mod models;
mod ppk;
mod proxycmd;
mod prompts;
mod recording;
mod sessionlog;
mod sshcert;
mod sftp;
mod socks5;
mod sshconfig;
mod ssh;
// The agent listing tests drive a fake agent over a real Unix socket, so the
// whole module is Unix only.
#[cfg(all(test, unix))]
mod agent_tests;
mod store;
mod suspend;
mod backup;
mod osdetect;
mod tunnel;
mod wordlist;

use std::sync::Arc;
use tauri::Manager;
use commands::AppState;
use prompts::PromptState;
use sftp::SftpClientState;
use ssh::SshState;
use store::load_app_data;
use tunnel::TunnelState;

/// The webview keeps its storage in a directory named after the app
/// identifier, so renaming the identifier strands whatever WebKit had put
/// under the old name. That matters because localStorage is in there, and
/// appStore.ts still migrates port forwardings, codeprints and custom themes
/// out of localStorage for anyone upgrading from a version before 0.5.0. A
/// fresh directory would leave the migration nothing to find and quietly lose
/// all three.
///
/// Renaming the directory has to happen before the webview opens it, so this
/// runs first thing. Linux only: the identifier is not what names this
/// directory on the other platforms, and BifroSSH only ships for Linux.
#[cfg(target_os = "linux")]
fn migrate_webview_data_dir() {
    const OLD_IDENTIFIER: &str = "com.bifrossh.app";
    const NEW_IDENTIFIER: &str = "io.github.aalmansadath.bifrossh";

    let Some(base) = dirs::data_dir() else { return };
    let (old, new) = (base.join(OLD_IDENTIFIER), base.join(NEW_IDENTIFIER));

    // An existing new directory means this already ran, or the user has never
    // been on an older version. Either way the old one is not ours to touch.
    if !old.is_dir() || new.exists() {
        return;
    }
    if let Err(e) = std::fs::rename(&old, &new) {
        // Not fatal. The cost is a webview that starts out empty, which loses
        // the pre-0.5.0 localStorage migration but nothing that is already in
        // data.json, so carrying on beats refusing to launch.
        eprintln!("Could not move webview data from {OLD_IDENTIFIER} to {NEW_IDENTIFIER}: {e}");
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "linux")]
    migrate_webview_data_dir();

    start();
}

/// The key, the document and anything that went wrong getting them, which is
/// everything the window needs to start.
struct Profile {
    secret_key: commands::KeyCell,
    app_data: models::AppData,
    startup_error: Option<String>,
}

impl Profile {
    fn failed(message: String) -> Self {
        Profile {
            secret_key: commands::KeyCell::default(),
            app_data: Default::default(),
            startup_error: Some(message),
        }
    }
}

fn open_profile() -> Profile {
    // Keyring first, .secret second, and a new key only when there is nothing
    // to lose. See keystore::unlock_or_init for why that last part matters.
    // Three ways this can go, and all of them start the window. A master
    // passphrase cannot be asked for before the UI exists, and a keystore that
    // will not open at all needs to say so somewhere the user is looking
    // rather than on a terminal nobody opened. The data directory is the same
    // argument: not being able to open it is exactly the thing worth saying.
    let data_dir = match store::get_data_dir() {
        Ok(dir) => dir,
        Err(e) => return Profile::failed(format!("{e:#}")),
    };

    let (secret_key, startup_error) = if keystore::is_first_run(&data_dir) {
        // Nothing has ever been written here. The user chooses how the key
        // should be kept before one exists, rather than having a file on disk
        // picked for them and having to undo it.
        (commands::KeyCell::default(), None)
    } else {
        match keystore::unlock(&data_dir) {
        Ok(unlocked) if unlocked.needs_passphrase => {
            (commands::KeyCell::default(), None)
        }
        Ok(unlocked) => {
            // Repeated on every launch so a keyring that appears later, a
            // desktop installed or a login keyring unlocked, starts being used
            // without the user having to do anything.
            let _ = keystore::store_keyring_wrapper(&data_dir, &unlocked.key);
            (commands::KeyCell::holding(unlocked.key), None)
        }
        Err(e) => {
            let message = format!("{e:#}");
            eprintln!("Cannot open the keystore: {message}");
            (commands::KeyCell::default(), Some(message))
        }
        }
    };

    // Stays empty while locked. Nothing can overwrite the real file from here,
    // because every save needs the key and the key is not there yet.
    match secret_key.get() {
        None => Profile { secret_key, app_data: Default::default(), startup_error },
        Some(key) => match load_app_data(&key) {
            Ok(app_data) => Profile { secret_key, app_data, startup_error },
            // store::load_app_data_in falls back to the backup on its own, so
            // getting here means neither copy could be read. Starting with an
            // empty document and a usable key would let the next save write
            // that emptiness over a file somebody may still be able to
            // recover, so the key is dropped along with the data: the window
            // opens, says what happened, and can do nothing else.
            Err(e) => Profile::failed(format!("{e:#}")),
        },
    }
}

/// The state every command reads, around an opened profile.
fn app_state(profile: Profile) -> AppState {
    AppState {
        data: tokio::sync::Mutex::new(profile.app_data),
        secret_key: profile.secret_key,
        startup_error: profile.startup_error,
        ssh_state: Arc::new(SshState::new()),
        sftp_state: Arc::new(SftpClientState::new()),
        tunnel_state: Arc::new(TunnelState::new()),
        container_state: Default::default(),
        prompts: Arc::new(PromptState::new()),
    }
}

/// Builds and runs the app.
///
/// Split out so every way of failing before this point can still reach it:
/// there is nowhere else to report a startup failure, since the only thing
/// that can show the user anything is the window this opens.
///
/// The profile is opened once the app is running rather than before: on the
/// desktop by a plugin set up after single-instance, so a second launch hands
/// over its command line and exits without touching the keystore; on Android
/// from setup, since Android tells the app where its own directory is only
/// once it runs. Plugins are set up before the config's windows are made, so
/// the page cannot call a command before the state is there. On Android the
/// window is not created from the config (tauri.android.conf.json) but after
/// the state is in place, for the same reason.
fn start() {
    let builder = tauri::Builder::default();
    // First, as the plugin asks: a second launch hands its command line over
    // and exits before anything else in it starts.
    #[cfg(not(target_os = "android"))]
    let builder = builder
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| launch::second_launch(app, args)))
        .manage(launch::PendingLaunch::from_args(std::env::args()))
        .plugin(
            tauri::plugin::Builder::<tauri::Wry, ()>::new("bifrossh-profile")
                .setup(|app, _| {
                    app.manage(app_state(open_profile()));
                    Ok(())
                })
                .build(),
        );
    let builder = builder.plugin(tauri_plugin_opener::init());
    #[cfg(target_os = "android")]
    let builder = builder.plugin(android::init());
    builder
        .manage(commands::DetachedTabs::default())
        .manage(origin::OriginStash::default())
        .register_uri_scheme_protocol(origin::SCHEME, origin::serve)
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                commands::window_destroyed(window.app_handle(), window.label());
            }
        })
        // Started before the window so the first paint already knows whether
        // the desktop wants light or dark, rather than flashing the default.
        .setup(|app| {
            #[cfg(target_os = "android")]
            {
                match app.path().app_data_dir() {
                    Ok(dir) => store::set_android_data_root(dir),
                    Err(e) => eprintln!("No app data directory: {e}"),
                }
                app.manage(app_state(open_profile()));
            }
            appearance::watch(app.handle().clone());
            suspend::watch(app.handle().clone());
            netwatch::watch(app.handle().clone());
            // Built here rather than by Tauri, which would load it from its
            // own origin. See origin.rs for why the app has one of its own.
            if let Some(config) = app.config().app.windows.first() {
                let mut config = config.clone();
                config.url = origin::start_url(app.handle());
                let window = tauri::WebviewWindowBuilder::from_config(app.handle(), &config)?.build()?;
                commands::show_if_unpainted(window);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_servers,
            commands::save_server,
            commands::get_server_password,
            commands::delete_server,
            commands::delete_servers,
            commands::set_servers_group,
            commands::add_servers_tag,
            commands::remove_servers_tag,
            commands::list_keys,
            commands::import_key_from_path,
            commands::save_key_from_content,
            commands::generate_key,
            commands::get_key_content,
            commands::update_key,
            commands::delete_key,
            commands::set_key_certificate,
            commands::inspect_key_certificate,
            commands::check_certificate,
            commands::list_identities,
            commands::save_identity,
            commands::delete_identity,
            commands::system_appearance,
            commands::platform,
            commands::storage_access,
            commands::request_storage_access,
            commands::android_keep_alive,
            commands::android_volume_keys,
            commands::android_orientation,
            commands::android_secure,
            commands::take_launch,
            commands::host_used,
            commands::android_pin_host,
            commands::hosts_removed,
            commands::data_dir,
            commands::clipboard_read_text,
            commands::get_settings,
            commands::save_settings,
            commands::list_fonts,
            commands::scan_ssh_config,
            commands::import_ssh_config_hosts,
            commands::scan_client_export,
            commands::import_client_hosts,
            commands::default_export_dir,
            commands::export_data,
            commands::write_text_file,
            commands::read_text_file,
            commands::preview_import,
            commands::import_data,
            commands::get_port_forwardings,
            commands::save_port_forwardings,
            commands::get_codeprints,
            commands::save_codeprints,
            commands::get_sftp_bookmarks,
            commands::save_sftp_bookmarks,
            commands::get_open_tabs,
            commands::save_open_tabs,
            commands::get_command_history,
            commands::record_commands,
            commands::clear_command_history,
            commands::get_custom_themes,
            commands::save_custom_themes,
            commands::vault_status,
            commands::initialize_vault,
            commands::generate_passphrase,
            commands::unlock_vault,
            commands::lock_vault,
            commands::keystore_status,
            commands::set_master_passphrase,
            commands::set_always_ask,
            commands::remove_master_passphrase,
            commands::unlock_vault_biometric,
            commands::unlock_vault_pin,
            commands::enable_biometric,
            commands::disable_biometric,
            commands::set_app_pin,
            commands::remove_app_pin,
            commands::respond_host_key,
            commands::respond_auth_prompt,
            commands::list_known_hosts,
            commands::list_agent_keys,
            commands::forget_known_host,
            commands::convert_ppk,
            commands::detect_server_os,
            commands::probe_host,
            commands::ssh_connect,
            commands::ssh_connect_quick,
            commands::ssh_send_input,
            commands::ssh_resize,
            commands::ssh_attach,
            commands::ssh_hold,
            commands::window_detach,
            commands::window_take,
            commands::window_stash,
            commands::window_focus,
            origin::origin_export,
            origin::origin_import,
            origin::origin_moved,
            commands::ssh_disconnect,
            commands::ssh_check_sessions,
            commands::ssh_host_stats,
            commands::ssh_set_log,
            commands::ssh_set_recording,
            commands::local_shell_connect,
            commands::recording_dir,
            commands::reveal_file,
            commands::session_log_dir,
            commands::sftp_local_home,
            commands::sftp_list_local,
            commands::sftp_connect_remote,
            commands::ssh_send_bytes,
            commands::ssh_transfer_done,
            commands::local_file_create,
            commands::local_file_append,
            commands::local_file_read_chunk,
            commands::local_file_info,
            commands::local_file_remove,
            commands::containers_connect,
            commands::containers_list,
            commands::containers_action,
            commands::containers_disconnect,
            commands::containers_sudo_on,
            commands::containers_sudo_off,
            commands::sftp_get_home,
            commands::sftp_list_remote,
            commands::sftp_disconnect_remote,
            commands::sftp_probe_remote,
            commands::sftp_upload,
            commands::sftp_download,
            commands::sftp_copy_remote_to_remote,
            commands::sftp_cancel_transfer,
            commands::sftp_create_local_dir,
            commands::sftp_mkdir,
            commands::sftp_delete_local,
            commands::sftp_rename_local,
            commands::sftp_delete_remote,
            commands::sftp_rename_remote,
            commands::sftp_conflicts,
            commands::sftp_recopy,
            commands::sftp_compare_trees,
            commands::sftp_open_local,
            commands::sftp_open_remote,
            commands::sftp_set_mode_local,
            commands::sftp_set_mode_remote,
            commands::sftp_download_archive,
            commands::sftp_upload_archive,
            commands::sftp_copy_archive,
            commands::sftp_set_owner_local,
            commands::sftp_set_owner_remote,
            commands::tunnel_start,
            commands::tunnel_stop,
        ])
        .run(tauri::generate_context!())
        .expect("Error running BifroSSH");
}
