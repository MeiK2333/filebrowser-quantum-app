//! Android native helpers for the downloader module:
//! - App-scoped Downloads directory (`getExternalFilesDir(DIRECTORY_DOWNLOADS)`)
//! - Opening downloaded files via `Intent.ACTION_VIEW` + NSH `FilesProvider`
//! - Sharing downloaded files via `Intent.ACTION_SEND` chooser

#![cfg(target_os = "android")]

use std::{
    mem::ManuallyDrop,
    path::{Path, PathBuf},
};

use jni::{
    JNIEnv,
    objects::{JObject, JString, JValue},
    sys::jobject,
};

const FLAG_GRANT_READ_URI_PERMISSION: i32 = 0x0000_0001;
const FLAG_ACTIVITY_NEW_TASK: i32 = 0x1000_0000;

fn app_context<'a>() -> Result<ManuallyDrop<JObject<'a>>, String> {
    let ctx_ptr = ndk_context::android_context().context() as jobject;
    if ctx_ptr.is_null() {
        return Err("Android Context 尚未初始化".to_owned());
    }
    // SAFETY: `ndk_context` holds a global ref owned for the process lifetime;
    // wrapping in `ManuallyDrop` ensures we never delete it.
    Ok(ManuallyDrop::new(unsafe { JObject::from_raw(ctx_ptr) }))
}

fn jstring_to_string(env: &mut JNIEnv<'_>, obj: JObject<'_>) -> Result<String, jni::errors::Error> {
    if obj.is_null() {
        return Ok(String::new());
    }
    let jstr = JString::from(obj);
    Ok(String::from(env.get_string(&jstr)?))
}

fn effective_mime(mime_hint: &str, fallback: &str) -> String {
    let trimmed = mime_hint.trim();
    if !trimmed.is_empty() && trimmed != "application/octet-stream" {
        return trimmed.to_owned();
    }
    let fb = fallback.trim();
    if !fb.is_empty() {
        return fb.to_owned();
    }
    "application/octet-stream".to_owned()
}

/// Resolves the app-specific external Downloads directory (zero permissions on all Android versions),
/// falling back to internal `filesDir/downloads`.
pub fn downloads_dir() -> Option<PathBuf> {
    let ctx = app_context().ok()?;
    nsh::with_env(|env| {
        let dir_type = env.new_string("Download")?;
        let ext_dir = env
            .call_method(
                &*ctx,
                "getExternalFilesDir",
                "(Ljava/lang/String;)Ljava/io/File;",
                &[JValue::Object(&dir_type)],
            )?
            .l()?;
        if !ext_dir.is_null() {
            let abs = env
                .call_method(&ext_dir, "getAbsolutePath", "()Ljava/lang/String;", &[])?
                .l()?;
            let s = jstring_to_string(env, abs)?;
            if !s.is_empty() {
                return Ok(Some(PathBuf::from(s)));
            }
        }

        let files_dir = env
            .call_method(&*ctx, "getFilesDir", "()Ljava/io/File;", &[])?
            .l()?;
        if !files_dir.is_null() {
            let abs = env
                .call_method(&files_dir, "getAbsolutePath", "()Ljava/lang/String;", &[])?
                .l()?;
            let s = jstring_to_string(env, abs)?;
            if !s.is_empty() {
                return Ok(Some(PathBuf::from(s).join("downloads")));
            }
        }
        Ok(None)
    })
    .ok()
    .flatten()
}

/// Opens a local file using Android's default viewer (`Intent.ACTION_VIEW`) via NSH's `FilesProvider`.
pub fn open_file(path: &Path, mime_hint: &str) -> Result<(), String> {
    if !path.exists() {
        return Err("本地文件不存在，可能已被移除".to_owned());
    }
    let ctx = app_context()?;
    let path_owned = path.to_path_buf();
    let mime_hint_owned = mime_hint.to_owned();

    let res = nsh::with_env(move |env| -> jni::errors::Result<Result<(), String>> {
        let served = match nsh::activity::content_uri(env, &path_owned) {
            Ok(Some(c)) => c,
            Ok(None) => {
                return Ok(Err(
                    "无法为该文件路径生成共享 URI（不在应用存储目录内）".to_owned()
                ));
            }
            Err(err) => return Ok(Err(format!("获取文件共享 URI 失败：{err}"))),
        };

        let mime = effective_mime(&mime_hint_owned, &served.mime);
        let action = env.new_string("android.intent.action.VIEW")?;
        let intent = env.new_object(
            "android/content/Intent",
            "(Ljava/lang/String;)V",
            &[JValue::Object(&action)],
        )?;
        let jmime = env.new_string(&mime)?;
        env.call_method(
            &intent,
            "setDataAndType",
            "(Landroid/net/Uri;Ljava/lang/String;)Landroid/content/Intent;",
            &[
                JValue::Object(served.uri.as_obj()),
                JValue::Object(&jmime),
            ],
        )?;
        env.call_method(
            &intent,
            "addFlags",
            "(I)Landroid/content/Intent;",
            &[JValue::Int(
                FLAG_GRANT_READ_URI_PERMISSION | FLAG_ACTIVITY_NEW_TASK,
            )],
        )?;

        if !nsh::activity::can_start(env, &intent) {
            let any_mime = env.new_string("*/*")?;
            env.call_method(
                &intent,
                "setDataAndType",
                "(Landroid/net/Uri;Ljava/lang/String;)Landroid/content/Intent;",
                &[
                    JValue::Object(served.uri.as_obj()),
                    JValue::Object(&any_mime),
                ],
            )?;
            if !nsh::activity::can_start(env, &intent) {
                return Ok(Err("未找到可打开此类型文件的系统应用".to_owned()));
            }
        }

        let chooser_title = env.new_string("打开方式")?;
        let chooser = env
            .call_static_method(
                "android/content/Intent",
                "createChooser",
                "(Landroid/content/Intent;Ljava/lang/CharSequence;)Landroid/content/Intent;",
                &[JValue::Object(&intent), JValue::Object(&chooser_title)],
            )?
            .l()?;
        env.call_method(
            &chooser,
            "addFlags",
            "(I)Landroid/content/Intent;",
            &[JValue::Int(
                FLAG_GRANT_READ_URI_PERMISSION | FLAG_ACTIVITY_NEW_TASK,
            )],
        )?;
        env.call_method(
            &*ctx,
            "startActivity",
            "(Landroid/content/Intent;)V",
            &[JValue::Object(&chooser)],
        )?;
        Ok(Ok(()))
    });

    match res {
        Ok(inner) => inner,
        Err(err) => Err(format!("调用系统应用打开失败：{err}")),
    }
}

/// Picks a clean `type/subtype` MIME value (stripping `; charset=...` parameters).
fn clean_mime_type(raw: &str) -> Option<String> {
    let base = raw.split(';').next().unwrap_or("").trim();
    if base.is_empty()
        || base == "application/octet-stream"
        || !base.contains('/')
        || base.chars().any(char::is_whitespace)
    {
        return None;
    }
    Some(base.to_owned())
}

/// Prefers the extension-derived MIME type so targets filter accurately, falling back
/// to the server/task MIME hint and finally `application/octet-stream`.
fn share_mime_type(mime_hint: &str, extension_mime: &str) -> String {
    clean_mime_type(extension_mime)
        .or_else(|| clean_mime_type(mime_hint))
        .unwrap_or_else(|| "application/octet-stream".to_owned())
}

/// Reads and clears a pending Java exception, returning a concise readable detail.
fn take_java_exception_message(env: &mut JNIEnv<'_>, fallback: &str) -> String {
    let mut detail: Option<String> = None;
    if let Ok(exc) = env.exception_occurred()
        && !exc.is_null()
    {
        let _ = env.exception_clear();
        let exc_obj = JObject::from(exc);
        if let Ok(val) = env.call_method(&exc_obj, "toString", "()Ljava/lang/String;", &[])
            && let Ok(obj) = val.l()
            && let Ok(s) = jstring_to_string(env, obj)
            && !s.trim().is_empty()
        {
            detail = Some(s);
        }
    }
    if env.exception_check().unwrap_or(false) {
        let _ = env.exception_clear();
    }

    match detail {
        Some(d) if d.contains("ActivityNotFoundException") => {
            "没有可接收此文件的应用".to_owned()
        }
        Some(d) => {
            let short: String = d.chars().take(160).collect();
            format!("{fallback}（{short}）")
        }
        None => fallback.to_owned(),
    }
}

/// Shares a local file via Android's system Share Sheet (`Intent.ACTION_SEND`).
///
/// Best called inside `run_on_main_thread` so `nsh::presenting_activity` can start the
/// chooser from the foreground activity; falls back to the application context with
/// `FLAG_ACTIVITY_NEW_TASK` when no activity is available.
pub fn share_file(path: &Path, mime_hint: &str) -> Result<(), String> {
    if !path.is_file() {
        return Err("本地文件不存在，无法分享".to_owned());
    }
    let path_owned = path.to_path_buf();
    let mime_hint_owned = mime_hint.to_owned();

    let res = nsh::with_env(move |env| -> jni::errors::Result<Result<(), String>> {
        let served = match nsh::activity::content_uri(env, &path_owned) {
            Ok(Some(c)) => c,
            Ok(None) => return Ok(Err("无法为该文件生成分享 URI".to_owned())),
            Err(err) => return Ok(Err(format!("获取分享 URI 失败：{err}"))),
        };

        let mime = share_mime_type(&mime_hint_owned, &served.mime);
        let action = env.new_string("android.intent.action.SEND")?;
        let send = env.new_object(
            "android/content/Intent",
            "(Ljava/lang/String;)V",
            &[JValue::Object(&action)],
        )?;
        let jmime = env.new_string(&mime)?;
        env.call_method(
            &send,
            "setType",
            "(Ljava/lang/String;)Landroid/content/Intent;",
            &[JValue::Object(&jmime)],
        )?;
        let extra_stream = env.new_string("android.intent.extra.STREAM")?;
        env.call_method(
            &send,
            "putExtra",
            "(Ljava/lang/String;Landroid/os/Parcelable;)Landroid/content/Intent;",
            &[
                JValue::Object(&extra_stream),
                JValue::Object(served.uri.as_obj()),
            ],
        )?;

        // Set ClipData alongside EXTRA_STREAM so grantUriPermissionFromIntent reliably
        // grants read access across chooser / OEM share sheets and target apps.
        // Unlike the fluent Intent setters, `setClipData` returns void.
        let label = path_owned
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .filter(|n| !n.is_empty())
            .unwrap_or_else(|| "file".to_owned());
        let label_j = env.new_string(&label)?;
        let clip = env
            .call_static_method(
                "android/content/ClipData",
                "newRawUri",
                "(Ljava/lang/CharSequence;Landroid/net/Uri;)Landroid/content/ClipData;",
                &[
                    JValue::Object(&label_j),
                    JValue::Object(served.uri.as_obj()),
                ],
            )?
            .l()?;
        env.call_method(
            &send,
            "setClipData",
            "(Landroid/content/ClipData;)V",
            &[JValue::Object(&clip)],
        )?;

        env.call_method(
            &send,
            "addFlags",
            "(I)Landroid/content/Intent;",
            &[JValue::Int(FLAG_GRANT_READ_URI_PERMISSION)],
        )?;

        let title = env.new_string("分享文件")?;
        let chooser = env
            .call_static_method(
                "android/content/Intent",
                "createChooser",
                "(Landroid/content/Intent;Ljava/lang/CharSequence;)Landroid/content/Intent;",
                &[JValue::Object(&send), JValue::Object(&title)],
            )?
            .l()?;

        let activity = nsh::presenting_activity(env)?;
        let start_res = match &activity {
            Some(act) => env
                .call_method(
                    act.as_obj(),
                    "startActivity",
                    "(Landroid/content/Intent;)V",
                    &[JValue::Object(&chooser)],
                )
                .map(|_| ()),
            None => {
                env.call_method(
                    &chooser,
                    "addFlags",
                    "(I)Landroid/content/Intent;",
                    &[JValue::Int(
                        FLAG_GRANT_READ_URI_PERMISSION | FLAG_ACTIVITY_NEW_TASK,
                    )],
                )?;
                let ctx = match app_context() {
                    Ok(c) => c,
                    Err(msg) => return Ok(Err(msg)),
                };
                env.call_method(
                    &*ctx,
                    "startActivity",
                    "(Landroid/content/Intent;)V",
                    &[JValue::Object(&chooser)],
                )
                .map(|_| ())
            }
        };

        if start_res.is_err() || env.exception_check().unwrap_or(false) {
            return Ok(Err(take_java_exception_message(
                env,
                "拉起系统分享失败",
            )));
        }
        Ok(Ok(()))
    });

    match res {
        Ok(inner) => inner,
        Err(err) => Err(format!("拉起系统分享失败：{err}")),
    }
}
