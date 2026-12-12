use std::{fs, io::BufRead, path::Path};
use tauri::{LogicalSize, Manager, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};

fn origin(input: &str) -> Result<Url, &'static str> {
    let url = Url::parse(input).map_err(|_| "Invalid scratch Studio URL")?;
    if url.scheme() != "http"
        || url.host_str() != Some("127.0.0.1")
        || !url.port().is_some_and(|port| port != 8751)
        || url.path() != "/"
        || url.query().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || !url.fragment().is_some_and(|value| {
            value.strip_prefix("token=").is_some_and(|token| {
                token.len() == 64 && token.bytes().all(|b| b.is_ascii_hexdigit())
            })
        })
    {
        return Err("Expected authenticated disposable loopback URL");
    }
    Ok(url)
}

fn extent(path: &Path) -> (f64, f64) {
    fs::read_to_string(path)
        .ok()
        .and_then(|value| {
            let (w, h) = value.split_once(' ')?;
            let w = w.parse::<f64>().ok()?;
            let h = h.parse::<f64>().ok()?;
            ((400.0..=2000.0).contains(&w) && (320.0..=1400.0).contains(&h)).then_some((w, h))
        })
        .unwrap_or((1040.0, 720.0))
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut input = String::new();
    std::io::stdin().lock().read_line(&mut input)?;
    let url = origin(input.trim_end())?;
    let allowed = url.origin();
    let capture = std::env::var_os("STUDIO_SPIKE_CAPTURE").is_some();
    let state = std::env::current_dir()?.join("window-size");
    let (width, height) = extent(&state);
    tauri::Builder::default()
        .setup(move |app| {
            let mut builder = WebviewWindowBuilder::new(app, "studio", WebviewUrl::External(url))
                .title("Studio Tauri Spike")
                .inner_size(width, height)
                .incognito(true)
                .on_navigation(move |url| url.origin() == allowed);
            #[cfg(target_os = "macos")]
            if capture {
                builder = builder
                    .initialization_script(include_str!("witness.js"))
                    .on_document_title_changed(|window, title| {
                        if !title.starts_with("Spike fixture:") {
                            return;
                        }
                        println!("fixture document title: {title}");
                        if title == "Spike fixture: thread=true focus=true inserted=true"
                            && let Err(error) = window.with_webview(|view| snapshot(view.inner()))
                        {
                            eprintln!("Snapshot setup failed: {error}");
                        }
                    });
            }
            let window = builder.build()?;
            let size_window = window.clone();
            window.on_window_event(move |event| {
                if let WindowEvent::Resized(size) = event
                    && let Ok(scale) = size_window.scale_factor()
                {
                    let size: LogicalSize<f64> = size.to_logical(scale);
                    if fs::write(&state, format!("{} {}", size.width, size.height)).is_err() {
                        eprintln!("Could not save scratch window size");
                    }
                }
            });
            if let Some(window) = app.get_webview_window("studio") {
                window.set_focus()?;
            }
            println!("spike window created ({width}x{height} logical)");
            Ok(())
        })
        .run(tauri::generate_context!())?;
    Ok(())
}

#[cfg(target_os = "macos")]
fn snapshot(view: *mut std::ffi::c_void) {
    use objc2_app_kit::NSImage;
    use objc2_foundation::NSError;
    use objc2_web_kit::WKWebView;
    let callback = block2::RcBlock::new(|image: *mut NSImage, _: *mut NSError| {
        // WebKit owns the image for the duration of this main-thread callback.
        let data = unsafe { image.as_ref() }.and_then(NSImage::TIFFRepresentation);
        match data.map(|data| fs::write("fixture.tiff", data.to_vec())) {
            Some(Ok(())) => println!("saved fixture snapshot"),
            _ => eprintln!("WebKit did not produce a fixture snapshot"),
        }
    });
    // Tauri supplies a live WKWebView on the main thread.
    let view = unsafe { &*view.cast::<WKWebView>() };
    unsafe { view.takeSnapshotWithConfiguration_completionHandler(None, &callback) };
}
