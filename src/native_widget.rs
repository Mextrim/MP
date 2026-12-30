use crate::discord::DiscordActivityState;
use std::{
    io::{Read, Write},
    net::TcpListener,
    sync::{Arc, RwLock},
    time::Duration,
};

pub const STYLES: [&str; 10] = [
    "Vinyl", "Pill", "Neon", "Glass", "Cassette", "Arcade", "Spectrum", "Spotify", "Apple",
    "Ticker",
];
fn escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}
fn page(state: &DiscordActivityState, style: usize) -> String {
    let style = style.min(STYLES.len() - 1);
    let backgrounds = [
        "linear-gradient(130deg,#283238,#13191d)",
        "linear-gradient(90deg,#182c30,#294c4a)",
        "linear-gradient(130deg,#291441,#103c52)",
        "rgba(35,45,57,.90)",
        "linear-gradient(90deg,#47392f,#26201e)",
        "linear-gradient(120deg,#272342,#242d55)",
        "linear-gradient(90deg,#163d36,#29355b)",
        "#18231e",
        "linear-gradient(120deg,#485471,#292c3c)",
        "#191d24",
    ];
    let radius = [18, 48, 14, 24, 12, 8, 18, 14, 28, 4][style];
    let cover = if state.cover.starts_with("https://") {
        format!("<img src=\"{}\" alt=\"\">", escape(&state.cover))
    } else {
        "<div class=\"disc\">♫</div>".into()
    };
    format!("<!doctype html><html><head><meta charset=\"utf-8\"><meta http-equiv=\"refresh\" content=\"2\"><style>
    *{{box-sizing:border-box}}body{{margin:0;background:transparent;font:16px 'Segoe UI',sans-serif;color:white}}
    .card{{display:flex;align-items:center;gap:14px;width:460px;min-height:96px;padding:12px;background:{bg};border:1px solid #ffffff25;border-radius:{radius}px;overflow:hidden}}
    img,.disc{{width:70px;height:70px;border-radius:12px;object-fit:cover;flex:none}}.disc{{display:grid;place-items:center;background:#59cdb6;color:#172528;font-size:32px}}
    .text{{min-width:0}}.title,.artist{{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}}.title{{font-size:20px;font-weight:650}}.artist{{color:#bec6ce;margin-top:3px}}.status{{font-size:10px;letter-spacing:2px;color:#59cdb6;margin-top:4px}}
    </style></head><body><div class=\"card\">{cover}<div class=\"text\"><div class=\"title\">{title}</div><div class=\"artist\">{artist}</div><div class=\"status\">{status}</div></div></div></body></html>",
        bg=backgrounds[style], title=escape(if state.title.is_empty() {"MP (MEX PLAYER)"} else {&state.title}),
        artist=escape(&state.artist), status=if state.is_playing {"NOW PLAYING"} else {"PAUSED"})
}
pub fn start(state: Arc<RwLock<DiscordActivityState>>) -> bool {
    let Ok(listener) = TcpListener::bind("127.0.0.1:37457") else {
        return false;
    };
    let _ = listener.set_nonblocking(true);
    std::thread::spawn(move || loop {
        match listener.accept() {
            Ok((mut stream, _)) => {
                let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                let mut buf = [0; 2048];
                let Ok(n) = stream.read(&mut buf) else {
                    continue;
                };
                let request = String::from_utf8_lossy(&buf[..n]);
                let path = request.split_whitespace().nth(1).unwrap_or("");
                let style = path
                    .split_once('?')
                    .and_then(|(_, q)| {
                        url::form_urlencoded::parse(q.as_bytes())
                            .find(|(k, _)| k == "style")
                            .and_then(|(_, v)| v.parse::<usize>().ok())
                    })
                    .unwrap_or(0);
                let html = page(&state.read().unwrap(), style);
                let response = format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",html.len(),html);
                let _ = stream.write_all(response.as_bytes());
            }
            Err(_) => std::thread::sleep(Duration::from_millis(100)),
        }
    });
    true
}
#[cfg(test)]
mod tests {
    #[test]
    fn escapes_html() {
        assert_eq!(super::escape("<a>&"), "&lt;a&gt;&amp;");
    }
}
