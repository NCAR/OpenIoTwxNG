import { createFileRoute } from "@tanstack/react-router";
import { useEffect } from "react";
import { ChatWidget } from "@/components/chat-widget";

/**
 * The chat window on its own, for the flasher pages. The flasher is a plain page of its own, so it cannot hold the chat; it puts this page in a small
 * frame in its corner instead. The conversation is kept in the browser tab, so it is the same one on every page of the site, opens where it was left,
 * and the frame is only as big as the chat is (a round button, or the open window).
 */
export const Route = createFileRoute("/chat-embed")({
  head: () => ({ meta: [{ title: "Chat | OpenIoTwx" }, { name: "robots", content: "noindex" }] }),
  component: ChatEmbed,
});

function ChatEmbed() {
  useEffect(() => {
    // See-through, so the page behind the frame shows around the chat. (color-scheme: normal so the frame is not painted a solid color.)
    const style = document.createElement("style");
    style.textContent = "html,body{background:transparent !important;color-scheme:normal !important;}";
    document.head.appendChild(style);
    return () => style.remove();
  }, []);
  return <ChatWidget embedded />;
}
