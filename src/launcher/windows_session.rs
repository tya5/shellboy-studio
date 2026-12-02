//! The GUI-subsystem bundle server has no console session-end delivery. A hidden
//! top-level window receives broadcasts (a message-only window would not).
use std::{io, ptr::null_mut, sync::mpsc, thread};
use tokio_util::sync::CancellationToken;
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, WPARAM},
    System::LibraryLoader::GetModuleHandleW,
    UI::WindowsAndMessaging::{
        CREATESTRUCTW, CreateWindowExW, DefWindowProcW, DispatchMessageW, GWLP_USERDATA,
        GetMessageW, GetWindowLongPtrW, MSG, PostMessageW, PostQuitMessage, RegisterClassW,
        SetWindowLongPtrW, WM_CLOSE, WM_DESTROY, WM_ENDSESSION, WM_NCCREATE, WM_QUERYENDSESSION,
        WNDCLASSW,
    },
};

struct Session {
    cancel: CancellationToken,
    drained: mpsc::Receiver<()>,
}

pub struct SessionEnd {
    // HWND is only passed back to PostMessage, never dereferenced across threads.
    window: isize,
    drained: Option<mpsc::Sender<()>>,
    thread: Option<thread::JoinHandle<()>>,
}

impl SessionEnd {
    pub fn register(cancel: CancellationToken) -> io::Result<Self> {
        let (drained, completion) = mpsc::channel();
        let (ready, window) = mpsc::sync_channel(1);
        let thread = thread::Builder::new()
            .name("studio-session-end".into())
            .spawn(move || {
                let session = Session {
                    cancel,
                    drained: completion,
                };
                run_window(&session, ready);
            })?;
        match window.recv() {
            Ok(Ok(window)) => Ok(Self {
                window,
                drained: Some(drained),
                thread: Some(thread),
            }),
            result => {
                let _ = thread.join();
                Err(result
                    .ok()
                    .and_then(Result::err)
                    .unwrap_or_else(|| io::Error::other("Studio session window did not start")))
            }
        }
    }
}

impl Drop for SessionEnd {
    fn drop(&mut self) {
        // The server's join has completed; unblock WM_ENDSESSION before joining the window thread.
        drop(self.drained.take());
        unsafe {
            PostMessageW(self.window as HWND, WM_CLOSE, 0, 0);
        }
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

fn run_window(session: &Session, ready: mpsc::SyncSender<io::Result<isize>>) {
    let class: Vec<u16> = "ShellboyStudioSessionEnd\0".encode_utf16().collect();
    // SAFETY: registration, creation, and dispatch all run on this thread. The class
    // name is NUL-terminated and session outlives the window and its callbacks.
    unsafe {
        let module = GetModuleHandleW(std::ptr::null());
        let spec = WNDCLASSW {
            lpfnWndProc: Some(window_proc),
            hInstance: module,
            lpszClassName: class.as_ptr(),
            ..Default::default()
        };
        if module.is_null() || RegisterClassW(&spec) == 0 {
            let _ = ready.send(Err(io::Error::last_os_error()));
            return;
        }
        let hwnd = CreateWindowExW(
            0,
            class.as_ptr(),
            class.as_ptr(),
            0,
            0,
            0,
            0,
            0,
            null_mut(),
            null_mut(),
            module,
            std::ptr::from_ref(session).cast(),
        );
        if hwnd.is_null() {
            let _ = ready.send(Err(io::Error::last_os_error()));
            return;
        }
        if ready.send(Ok(hwnd as isize)).is_err() {
            return;
        }
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, null_mut(), 0, 0) > 0 {
            DispatchMessageW(&msg);
        }
    }
}

unsafe extern "system" fn window_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    // SAFETY: WM_NCCREATE provides the creation structure; the stored Session
    // pointer is confined to the window thread and valid throughout dispatch.
    unsafe {
        match msg {
            WM_NCCREATE => {
                let create = &*(lparam as *const CREATESTRUCTW);
                SetWindowLongPtrW(hwnd, GWLP_USERDATA, create.lpCreateParams as isize);
                1
            }
            WM_QUERYENDSESSION => 1,
            WM_ENDSESSION => {
                if wparam != 0
                    && let Some(session) =
                        (GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *const Session).as_ref()
                {
                    session.cancel.cancel();
                    // Join indirectly; this thread must not perform the Core IPC or await itself.
                    let _ = session.drained.recv();
                }
                0
            }
            WM_DESTROY => {
                PostQuitMessage(0);
                0
            }
            _ => DefWindowProcW(hwnd, msg, wparam, lparam),
        }
    }
}
