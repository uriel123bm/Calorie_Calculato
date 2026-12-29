import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchWhatsAppLink = vi.fn();
const fetchTelegramLink = vi.fn();

vi.mock("../services/whatsappApi", () => ({
  fetchWhatsAppLink: () => fetchWhatsAppLink(),
}));

vi.mock("../services/telegramApi", () => ({
  fetchTelegramLink: () => fetchTelegramLink(),
}));

import { useChatBotStatus } from "./useChatBotStatus";

function whatsapp(configured: boolean, linked = false) {
  return { linked, phone: linked ? "••••1234" : null, code_expires_at: null, configured };
}

function telegram(configured: boolean, linked = false) {
  return { linked, chat: linked ? "••••1234" : null, configured };
}

describe("useChatBotStatus", () => {
  beforeEach(() => {
    fetchWhatsAppLink.mockReset();
    fetchTelegramLink.mockReset();
    fetchWhatsAppLink.mockResolvedValue(whatsapp(false));
    fetchTelegramLink.mockResolvedValue(telegram(false));
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it("starts unconfigured and unlinked, then reports both from the backend", async () => {
    fetchTelegramLink.mockResolvedValue(telegram(true, false));

    const { result } = renderHook(() => useChatBotStatus(true));

    expect(result.current).toEqual({ configured: false, linked: false });
    await waitFor(() => expect(result.current.configured).toBe(true));
    expect(result.current.linked).toBe(false);
  });

  it("reports linked when a channel is connected", async () => {
    fetchTelegramLink.mockResolvedValue(telegram(true, true));

    const { result } = renderHook(() => useChatBotStatus(true));

    await waitFor(() => expect(result.current.linked).toBe(true));
  });

  it("treats a linked WhatsApp number as connected too", async () => {
    fetchWhatsAppLink.mockResolvedValue(whatsapp(true, true));

    const { result } = renderHook(() => useChatBotStatus(true));

    await waitFor(() => expect(result.current.linked).toBe(true));
    expect(result.current.configured).toBe(true);
  });

  it("stays hidden when neither channel is configured", async () => {
    const { result } = renderHook(() => useChatBotStatus(true));

    await waitFor(() => expect(fetchTelegramLink).toHaveBeenCalledTimes(1));
    expect(result.current).toEqual({ configured: false, linked: false });
  });

  it("keeps the row when one channel request fails", async () => {
    fetchWhatsAppLink.mockRejectedValue(new Error("404"));
    fetchTelegramLink.mockResolvedValue(telegram(true, false));

    const { result } = renderHook(() => useChatBotStatus(true));

    await waitFor(() => expect(result.current.configured).toBe(true));
  });

  it("shows the cached answers before the request lands", () => {
    localStorage.setItem("chatbot:configured:v1", "1");
    localStorage.setItem("chatbot:linked:v1", "1");

    const { result } = renderHook(() => useChatBotStatus(true));

    expect(result.current).toEqual({ configured: true, linked: true });
  });

  it("keeps the cached answers when both requests fail", async () => {
    localStorage.setItem("chatbot:configured:v1", "1");
    fetchWhatsAppLink.mockRejectedValue(new Error("offline"));
    fetchTelegramLink.mockRejectedValue(new Error("offline"));

    const { result } = renderHook(() => useChatBotStatus(true));

    await waitFor(() => expect(fetchTelegramLink).toHaveBeenCalledTimes(1));
    expect(result.current.configured).toBe(true);
  });

  it("does not ask while disabled", () => {
    renderHook(() => useChatBotStatus(false));
    expect(fetchTelegramLink).not.toHaveBeenCalled();
    expect(fetchWhatsAppLink).not.toHaveBeenCalled();
  });
});
