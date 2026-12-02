# agent-hub

[English](README.md) | **Tiếng Việt** · [Website](https://minhbc97.github.io/agent-hub/)

**Giảm ~80% token nền cho Claude Code (~49k → ~10k) và tự động chuyển đổi engine khi hết quota 5 giờ — chạy 100% local trên Windows, macOS và Linux.**

![Trang chủ Agent Hub: mỗi agent ngồi một bàn trong văn phòng nhìn từ trên xuống](site/assets/home.png)

Agent Hub là giao diện web tự host cho các agent CLI bạn đang dùng (**Claude Code**, **Codex**, **Antigravity** hoặc lệnh tùy chỉnh). Hub giúp giảm lãng phí token nền và giữ công việc chạy tiếp khi chạm giới hạn quota 5 giờ:

- **Giảm ~80% token nền cho Claude Code (Chế độ gọn)**: Mặc định `claude -p` nạp toàn bộ plugin, hook, skill và MCP ở cấp user (~49k token mỗi lần gọi). Chế độ gọn truyền `--strict-mcp-config`, `--setting-sources project,local` và chỉ giữ tool cốt lõi (~10k token), kèm chọn bật MCP riêng cho từng agent trên cả Claude Code và Codex.
- **Tự động chuyển engine khi hết quota 5 giờ**: Đọc hạn mức trực tiếp từ từng CLI. Khi Claude, Codex hay Antigravity chạm ngưỡng bạn đặt, hub tự viết **sổ bàn giao (handoff)** và chuyển sang engine dự phòng — giữ nguyên git worktree của task — hoặc tạm giữ việc tới giờ reset.
- **Xoay session theo prompt cache**: Trước khi context phình to hoặc cache 60 phút hết hạn, agent viết sổ bàn giao ngắn để session sau bắt đầu gọn nhẹ.
- **Điều phối nhiều agent trong git worktree riêng**: Giao mục tiêu cho Lead Agent, chia task qua outbox JSON (câu trả lời thường chỉ gửi cho bạn nên không lặp vô tận), xem diff trước khi tự merge.

Dữ liệu là một file SQLite trên máy bạn, server chỉ nghe `127.0.0.1`, và hub không đọc đăng nhập của CLI. Với Claude, cấu hình MCP được chọn cho agent chỉ được chép vào file tạm trong lượt chạy rồi xóa ngay. Nếu cấu hình agent OpenRouter, prompt được gửi tới API OpenRouter.

## Bắt đầu nhanh

Cần Node.js 24 trở lên và ít nhất một agent CLI đã cài và đăng nhập:
[Claude Code](https://docs.claude.com/en/docs/claude-code), [Codex](https://github.com/openai/codex) hoặc
[Antigravity](https://antigravity.google/docs/cli/install). Có API key OpenRouter cũng dùng được, cho agent chỉ trả lời
text.

```bash
npx @minhbc/agent-hub@latest
```

Mở <http://127.0.0.1:4310>. Tạo workspace (tên, đường dẫn repo, thư mục worktree nếu muốn), rồi tạo Lead Agent khi
popup hiện ra. Bấm **Chạy thử** trên agent để kiểm tra nó trả lời trong **Hộp thư**.

Dữ liệu nằm ở `./data` trong thư mục bạn chạy lệnh. Muốn luôn dùng một chỗ cố định:

```bash
npx @minhbc/agent-hub@latest --data "$HOME/.agent-hub"
```

## Tính năng

Engine và session:

- Adapter cho Claude Code, Codex và Antigravity (lượt mới, resume, token từng lượt), OpenRouter qua API, và lệnh tùy
  chỉnh nhận prompt qua stdin.
- Hàng đợi biết hạn mức: hub đọc hạn mức của từng CLI, giữ việc khi engine hết quota, và có thể chuyển agent sang
  engine dự phòng tới lúc reset.
- Trước khi session quá dài hoặc cache hết hạn, agent viết sổ bàn giao; session sau bắt đầu từ sổ đó thay vì đọc lại
  toàn bộ lịch sử.
- Chế độ gọn cho agent Claude giảm phần nền mỗi lần gọi từ khoảng 49k token xuống khoảng 10k.
- MCP được chọn riêng cho từng agent Claude và Codex; có thể thêm server ngay trong hub, hub chuyển giá trị cho lệnh
  `mcp add` của CLI.

Điều phối:

- Mỗi agent làm trong git worktree riêng (mặc định), repo dùng chung, hoặc thư mục tự chọn. Với worktree, code của task
  đi theo task qua từng bước và bạn xem diff trước khi tự merge.
- Routing star cho mọi tin đi qua Lead Agent; mesh cho các cặp được chọn nhắn thẳng.
- Loop guard dừng chuỗi tin agent→agent sau `maxHops` tin không có người chen vào.
- Giới hạn số agent chạy cùng lúc và số lượt mỗi giờ, timeout mỗi lượt kill cả cây tiến trình.

Giao diện:

- Board và list công việc (TODO / DOING / REVIEW / BLOCKED / DONE) với duyệt, trả lại, trả lời.
- Quy trình gồm các bước cho agent hoặc người, bước cần duyệt, quay lại bước trước khi bị trả, chạy tay hoặc cron.
- Hộp thư kiểu Slack với hàng "Cần bạn", trang chủ vẽ các agent ngồi ở bàn, sơ đồ ai nhắn cho ai, lịch sử lượt chạy
  kèm token và chi phí.
- Hướng dẫn trong app: coachmark, danh sách Bắt đầu và mẹo cấu hình theo từng agent.
- Thông báo hệ thống khi tab hub không được nhìn.
- Nhắc khi npm có phiên bản mới.
- Tiếng Việt và tiếng Anh, giao diện sáng và tối.

## Cấu hình

| Tùy chọn | Mặc định | Việc |
| --- | --- | --- |
| `--data <thư mục>` hoặc `HUB_DATA` | `./data` | Thư mục dữ liệu (DB SQLite, outbox của agent) |
| `HUB_PORT` | `4310` | Cổng HTTP |
| `AGENT_HUB_NO_UPDATE_CHECK=1` | chưa đặt | Tắt kiểm tra phiên bản npm tự động chạy nền. Agent OpenRouter đã cấu hình cũng gọi API OpenRouter. |
| `OPENROUTER_API_KEY` | không có | Chỉ cần cho agent OpenRouter. Không lưu vào DB, không truyền cho tiến trình CLI |
| `<data>/models.json` | danh sách có sẵn | Thay danh sách model của engine trong ô chọn, vd. `{"claude":[{"id":"claude-opus-5-5","label":"Opus 5.5"}]}` |

## An toàn

Hub chạy lệnh trên máy bạn, nên:

- Server chỉ nghe `127.0.0.1`, chặn request ghi khác origin và chặn DNS rebinding.
- Agent Claude chạy với `--permission-mode acceptEdits` (lệnh như `npm test` chỉ chạy được khi có
  trong **Lệnh được phép** của agent, mặc định trống). `git push/merge/rebase` bị chặn trừ khi đúng lệnh đó được ghi
  trong **Lệnh được phép**.
- Agent Codex chạy `sandbox_mode="workspace-write"` (thêm `windows.sandbox="unelevated"` trên Windows). Cờ chỉ truyền
  cho từng lượt, không sửa `~/.codex/config.toml`.
- Agent Antigravity chạy với `--mode accept-edits`.

Kết nối tự động ra ngoài là kiểm tra phiên bản npm chạy nền; tắt bằng `AGENT_HUB_NO_UPDATE_CHECK=1`. Agent OpenRouter
gọi API khi được cấu hình.

Hạn chế đã biết: `--disallowedTools` của Claude chặn theo tiền tố lệnh, nên dạng như `git -C dir push` chưa bị chặn.

## Nền tảng

Đã chạy trên Windows 11. macOS và Linux chưa thử, rất mong được báo lỗi. Hộp chọn thư mục trên Linux cần `zenity` hoặc
`kdialog`.

## Tài liệu

- [Hướng dẫn sử dụng](docs/user-guide.md): workspace, agent, hộp thư, task, workflow, xử lý sự cố
- [Kiến trúc](docs/architecture.md): vòng đời tin nhắn, giao thức outbox, loop guard, sổ bàn giao, dữ liệu
- [API REST và SSE](docs/api.md)
- [Engine](docs/engines.md): các adapter, engine dự phòng, cách thêm engine mới

## Lộ trình

- Giờ làm việc: giờ agent bắt đầu, dừng, ngừng nhận việc mới
- Thông báo: đã có thông báo hệ thống trên trình duyệt; Slack và Telegram vẫn nằm trong lộ trình.
- Xuất / nhập cấu hình
- % hạn mức đã dùng cho Antigravity (CLI chỉ báo khi đã hết quota)

## Đóng góp

Xem [CONTRIBUTING.md](CONTRIBUTING.md). Lịch sử thay đổi ở [CHANGELOG.md](CHANGELOG.md).

## Giấy phép

[MIT](LICENSE). Avatar dùng [DiceBear Micah](https://www.dicebear.com/styles/micah/) (CC BY 4.0).
