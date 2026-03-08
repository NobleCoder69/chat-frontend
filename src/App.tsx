import React, { useState, useRef } from "react";

type ChatMessage = {
  role: "user" | "assistant" | "system";
  content: string;
};

type SSEMessage =
  | { type: "checkpoint"; checkpoint_id: string }
  | { type: "content"; content: string }
  | { type: "search_start"; query: string }
  | { type: "search_results"; urls: string[] }
  | { type: "end" };

function App() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [checkpointId, setCheckpointId] = useState<string | null>(null);
  const [searchStatus, setSearchStatus] = useState<string | null>(null);

  const [uploading, setUploading] = useState(false);
  const [uploadInfo, setUploadInfo] = useState<string | null>(null);

  const currentAssistantIndex = useRef<number | null>(null);
  const eventSourceRef = useRef<EventSource | null>(null);

  const BACKEND_URL = "http://127.0.0.1:8000";

  const handleSend = () => {
    const trimmed = input.trim();
    if (!trimmed || loading) return;

    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }

    setMessages((prev) => [...prev, { role: "user", content: trimmed }]);
    setInput("");
    setSearchStatus(null);
    setLoading(true);

    setMessages((prev) => {
      const newMessages: ChatMessage[] = [
        ...prev,
        { role: "assistant", content: "" },
      ];
      currentAssistantIndex.current = newMessages.length - 1;
      return newMessages;
    });

    const encodedMessage = encodeURIComponent(trimmed);
    let url = `${BACKEND_URL}/chat_stream/${encodedMessage}`;
    if (checkpointId) {
      url += `?checkpoint_id=${encodeURIComponent(checkpointId)}`;
    }

    const es = new EventSource(url);
    eventSourceRef.current = es;

    es.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data) as SSEMessage;

        if (data.type === "checkpoint") {
          setCheckpointId(data.checkpoint_id);
        } else if (data.type === "content") {
          const chunk = data.content ?? "";
          if (!chunk) return;

          setMessages((prev) => {
            if (currentAssistantIndex.current === null) return prev;
            const idx = currentAssistantIndex.current;
            const updated = [...prev];
            const msg = updated[idx];
            updated[idx] = {
              ...msg,
              content: msg.content + chunk,
            };
            return updated;
          });
        } else if (data.type === "search_start") {
          setSearchStatus(`Searching: ${data.query}`);
        } else if (data.type === "search_results") {
          const urls: string[] = data.urls ?? [];
          if (urls.length > 0) {
            setMessages((prev) => [
              ...prev,
              {
                role: "system",
                content: "Search results:\n" + urls.join("\n"),
              },
            ]);
          }
          setSearchStatus(null);
        } else if (data.type === "end") {
          setLoading(false);
          es.close();
          eventSourceRef.current = null;
        }
      } catch (err) {
        console.error("Error parsing SSE event", err);
      }
    };

    es.onerror = (err) => {
      console.error("SSE error", err);
      setLoading(false);
      setSearchStatus("Stream error");
      es.close();
      eventSourceRef.current = null;
    };
  };

  const handleKeyDown: React.KeyboardEventHandler<HTMLTextAreaElement> = (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleFileChange: React.ChangeEventHandler<HTMLInputElement> = async (
    e
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploading(true);
    setUploadInfo(null);

    const formData = new FormData();
    formData.append("file", file);

    try {
      const res = await fetch(`${BACKEND_URL}/upload_pdf`, {
        method: "POST",
        body: formData,
      });
      if (!res.ok) {
        let detail = "";
        try {
          const data = await res.json();
          detail = data.detail || "";
        } catch {
          /* ignore */
        }
        throw new Error(detail || "Upload failed");
      }
      const data = await res.json();
      setUploadInfo(
        `Indexed ${data.pages} pages, ${data.chunks} chunks from "${file.name}".`
      );
    } catch (err: unknown) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      setUploadInfo(`Upload error: ${errorMessage}`);
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  return (
    <div style={styles.app}>
      <div
        style={{
          display: "flex",
          width: "100%",
          maxWidth: 1100,
          borderLeft: "1px solid #111827",
          borderRight: "1px solid #111827",
          backgroundColor: "#020617",
        }}
      >
        <div style={styles.sidebar}>
          <div style={styles.sidebarHeader}>LangGraph Chat</div>
          <button
            style={styles.newChatButton}
            onClick={() => {
              setMessages([]);
              setCheckpointId(null);
            }}
          >
            + New chat
          </button>

          {/* PDF upload */}
          <label
            style={{
              fontSize: "0.8rem",
              color: "#9ca3af",
              marginTop: 10,
              marginBottom: 4,
              display: "block",
            }}
          >
            Upload PDF
          </label>
          <input
            type="file"
            accept="application/pdf"
            onChange={handleFileChange}
            style={{
              fontSize: "0.8rem",
              color: "#e5e7eb",
              marginBottom: 4,
            }}
          />
          {uploading && (
            <div style={{ fontSize: "0.75rem", color: "#9ca3af", marginTop: 2 }}>
              Uploading and indexing...
            </div>
          )}
          {uploadInfo && (
            <div style={{ fontSize: "0.75rem", color: "#9ca3af", marginTop: 2 }}>
              {uploadInfo}
            </div>
          )}

          <div style={styles.sidebarFooter}>
            <span style={{ fontSize: "0.75rem", color: "#9ca3af" }}>
              Thread: {checkpointId ?? "none"}
            </span>
          </div>
        </div>

        <div style={styles.main}>
          <header style={styles.header}>
            <div>
              <div style={styles.headerTitle}>Groq Assistant</div>
              <div style={styles.headerSubtitle}>
                Llama‑3.3‑70B via LangGraph + FastAPI
              </div>
            </div>
          </header>

          <main style={styles.chatArea}>
            {messages.length === 0 && (
              <div style={styles.emptyState}>
                <h1 style={styles.emptyTitle}>
                  What can I help you with today?
                </h1>
                <p style={styles.emptySubtitle}>
                  Ask a question, request code, or try: “Explain my code step by
                  step.”
                </p>
              </div>
            )}

            <div style={styles.messages}>
              {messages.map((m, i) => (
                <div
                  key={i}
                  style={{
                    ...styles.messageRow,
                    justifyContent:
                      m.role === "user" ? "flex-end" : "flex-start",
                  }}
                >
                  <div
                    style={{
                      ...styles.avatar,
                      background:
                        m.role === "user"
                          ? "linear-gradient(135deg,#4f46e5,#22c55e)"
                          : "#020617",
                    }}
                  >
                    {m.role === "user"
                      ? "U"
                      : m.role === "assistant"
                      ? "A"
                      : "S"}
                  </div>
                  <div
                    style={{
                      ...styles.bubble,
                      ...(m.role === "user"
                        ? styles.userBubble
                        : styles.assistantBubble),
                    }}
                  >
                    {m.content}
                  </div>
                </div>
              ))}

              {searchStatus && (
                <div style={styles.systemNotice}>{searchStatus}</div>
              )}

              {loading && (
                <div style={styles.messageRow}>
                  <div style={{ ...styles.avatar, background: "#020617" }}>
                    A
                  </div>
                  <div style={styles.typingBubble}>
                    <span style={styles.dot}></span>
                    <span style={styles.dot}></span>
                    <span style={styles.dot}></span>
                  </div>
                </div>
              )}
            </div>
          </main>

          <footer style={styles.footer}>
            <div style={styles.inputContainer}>
              <textarea
                style={styles.textarea}
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Message the assistant..."
              />
              <button
                style={{
                  ...styles.sendButton,
                  opacity: !input.trim() || loading ? 0.6 : 1,
                  cursor:
                    !input.trim() || loading ? "not-allowed" : "pointer",
                }}
                onClick={handleSend}
                disabled={!input.trim() || loading}
              >
                ➤
              </button>
            </div>
            <div style={styles.footerNote}>
              Llama‑3.3‑70B via Groq. Messages may be used to improve service.
            </div>
          </footer>
        </div>
      </div>
    </div>
  );
}

const styles: { [k: string]: React.CSSProperties } = {
  app: {
    height: "100vh",
    width: "100vw",
    display: "flex",
    justifyContent: "center",
    alignItems: "stretch",
    backgroundColor: "#020617",
    color: "#e5e7eb",
    fontFamily:
      "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  },
  sidebar: {
    width: 260,
    borderRight: "1px solid #111827",
    background: "#030712",
    display: "flex",
    flexDirection: "column",
    padding: "12px 12px",
  },
  sidebarHeader: {
    fontSize: "1rem",
    fontWeight: 600,
    marginBottom: 12,
    color: "#e5e7eb",
  },
  newChatButton: {
    borderRadius: 8,
    border: "1px solid #4b5563",
    padding: "8px 10px",
    background: "#020617",
    color: "#e5e7eb",
    textAlign: "left" as const,
    fontSize: "0.9rem",
    marginBottom: 8,
  },
  sidebarFooter: {
    marginTop: "auto",
    paddingTop: 8,
    borderTop: "1px solid #111827",
  },
  main: {
    flex: 1,
    display: "flex",
    flexDirection: "column",
  },
  header: {
    padding: "12px 24px",
    borderBottom: "1px solid #111827",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    background:
      "linear-gradient(to right, rgba(15,23,42,0.95), rgba(15,23,42,0.7))",
    backdropFilter: "blur(8px)",
  },
  headerTitle: {
    fontSize: "1rem",
    fontWeight: 600,
    color: "#e5e7eb",
  },
  headerSubtitle: {
    fontSize: "0.8rem",
    color: "#9ca3af",
  },
  chatArea: {
    flex: 1,
    overflow: "hidden",
    display: "flex",
    flexDirection: "column",
  },
  emptyState: {
    textAlign: "center" as const,
    marginTop: 80,
  },
  emptyTitle: {
    fontSize: "1.7rem",
    fontWeight: 600,
    marginBottom: 8,
    color: "#e5e7eb",
  },
  emptySubtitle: {
    fontSize: "0.95rem",
    color: "#9ca3af",
  },
  messages: {
    flex: 1,
    overflowY: "auto",
    padding: "16px 24px 120px",
  },
  messageRow: {
    display: "flex",
    alignItems: "flex-start",
    gap: 8,
    marginBottom: 10,
  },
  avatar: {
    width: 28,
    height: 28,
    borderRadius: "999px",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontSize: "0.8rem",
    color: "#e5e7eb",
    marginTop: 4,
  },
  bubble: {
    maxWidth: "70%",
    borderRadius: 18,
    padding: "8px 12px",
    fontSize: "0.95rem",
    lineHeight: 1.5,
    whiteSpace: "pre-wrap",
  },
  userBubble: {
    background: "#1d4ed8",
    color: "white",
    borderBottomRightRadius: 4,
  },
  assistantBubble: {
    background: "#020617",
    border: "1px solid #111827",
    borderBottomLeftRadius: 4,
  },
  systemNotice: {
    fontSize: "0.8rem",
    color: "#9ca3af",
    margin: "4px 0 12px 40px",
  },
  typingBubble: {
    background: "#020617",
    border: "1px solid #111827",
    borderRadius: 18,
    padding: "8px 12px",
    display: "inline-flex",
    gap: 4,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: "999px",
    backgroundColor: "#9ca3af",
    animation: "typing 1s infinite ease-in-out",
  },
  footer: {
    position: "relative",
    padding: "12px 24px 16px",
    borderTop: "1px solid #111827",
    background:
      "linear-gradient(to top, rgba(15,23,42,0.95), rgba(15,23,42,0.7))",
  },
  inputContainer: {
    maxWidth: 760,
    margin: "0 auto",
    position: "relative",
    background: "#020617",
    borderRadius: 24,
    border: "1px solid #374151",
    padding: "4px 44px 4px 12px",
    display: "flex",
    alignItems: "center",
  },
  textarea: {
    flex: 1,
    border: "none",
    outline: "none",
    background: "transparent",
    color: "#e5e7eb",
    resize: "none" as const,
    padding: "8px 4px",
    fontSize: "0.95rem",
  },
  sendButton: {
    position: "absolute",
    right: 6,
    bottom: 6,
    width: 28,
    height: 28,
    borderRadius: "999px",
    border: "none",
    background: "#16a34a",
    color: "white",
    fontSize: "0.9rem",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
  },
  footerNote: {
    maxWidth: 760,
    margin: "8px auto 0",
    fontSize: "0.75rem",
    color: "#6b7280",
    textAlign: "center" as const,
  },
};

export default App;
