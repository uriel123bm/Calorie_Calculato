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

import { useChatBotConfigured } from "./useChatBotConfigured";

function whatsapp(configured: boolean) {
  return { linked: false, phone: null, code_expires_at: null, configured };
}

function telegram(configured: boolean) {
  return { linked: false, chat: null, configured };
}

describe("useChatBotConfigured", () => {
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

  it("starts hidden and shows the row when Telegram is configured", async () => {
    fetchTelegramLink.mockResolvedValue(telegram(true));

    const { result } = renderHook(() => useChatBotConfigured(true));

    expect(result.current).toBe(false);
    await waitFor(() => expect(result.current).toBe(true));
    expect(fetchTelegramLink).toHaveBeenCalledTimes(1);
    expect(fetchWhatsAppLink).toHaveBeenCalledTimes(1);
  });

  it("shows the row when only WhatsApp is configured", async () => {
    fetchWhatsAppLink.mockResolvedValue(whatsapp(true));

    const { result } = renderHook(() => useChatBotConfigured(true));

    await waitFor(() => expect(result.current).toBe(true));
  });

  it("stays hidden when neither channel is configured", async () => {
    const { result } = renderHook(() => useChatBotConfigured(true));

    await waitFor(() => expect(fetchTelegramLink).toHaveBeenCalledTimes(1));
    expect(result.current).toBe(false);
  });

  it("keeps the row when one channel request fails", async () => {
    fetchWhatsAppLink.mockRejectedValue(new Error("404"));
    fetchTelegramLink.mockResolvedValue(telegram(true));

    const { result } = renderHook(() => useChatBotConfigured(true));

    await waitFor(() => expect(result.current).toBe(true));
  });

  it("shows the cached answer before the request lands", () => {
    localStorage.setItem("chatbot:configured:v1", "1");

    const { result } = renderHook(() => useChatBotConfigured(true));

    expect(result.current).toBe(true);
  });

  it("keeps the cached answer when both requests fail", async () => {
    localStorage.setItem("chatbot:configured:v1", "1");
    fetchWhatsAppLink.mockRejectedValue(new Error("offline"));
    fetchTelegramLink.mockRejectedValue(new Error("offline"));

    const { result } = renderHook(() => useChatBotConfigured(true));

    await waitFor(() => expect(fetchTelegramLink).toHaveBeenCalledTimes(1));
    expect(result.current).toBe(true);
  });

  it("does not ask while disabled", () => {
    renderHook(() => useChatBotConfigured(false));
    expect(fetchTelegramLink).not.toHaveBeenCalled();
    expect(fetchWhatsAppLink).not.toHaveBeenCalled();
  });
});
