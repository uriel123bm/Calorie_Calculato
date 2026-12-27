import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchWhatsAppLink = vi.fn();
vi.mock("../services/whatsappApi", () => ({
  fetchWhatsAppLink: () => fetchWhatsAppLink(),
}));

import { useWhatsAppConfigured } from "./useWhatsAppConfigured";

function status(configured: boolean) {
  return { linked: false, phone: null, code_expires_at: null, configured };
}

describe("useWhatsAppConfigured", () => {
  beforeEach(() => {
    fetchWhatsAppLink.mockReset();
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it("starts hidden and asks the backend once", async () => {
    fetchWhatsAppLink.mockResolvedValue(status(true));

    const { result } = renderHook(() => useWhatsAppConfigured(true));

    expect(result.current).toBe(false);
    await waitFor(() => expect(result.current).toBe(true));
    expect(fetchWhatsAppLink).toHaveBeenCalledTimes(1);
  });

  it("stays hidden when the backend is not configured", async () => {
    fetchWhatsAppLink.mockResolvedValue(status(false));

    const { result } = renderHook(() => useWhatsAppConfigured(true));

    await waitFor(() => expect(fetchWhatsAppLink).toHaveBeenCalledTimes(1));
    expect(result.current).toBe(false);
  });

  it("shows the cached answer before the request lands", () => {
    localStorage.setItem("whatsapp:configured:v1", "1");
    fetchWhatsAppLink.mockResolvedValue(status(true));

    const { result } = renderHook(() => useWhatsAppConfigured(true));

    expect(result.current).toBe(true);
  });

  it("keeps the cached answer when the request fails", async () => {
    localStorage.setItem("whatsapp:configured:v1", "1");
    fetchWhatsAppLink.mockRejectedValue(new Error("offline"));

    const { result } = renderHook(() => useWhatsAppConfigured(true));

    await waitFor(() => expect(fetchWhatsAppLink).toHaveBeenCalledTimes(1));
    expect(result.current).toBe(true);
  });

  it("does not ask while disabled", () => {
    renderHook(() => useWhatsAppConfigured(false));
    expect(fetchWhatsAppLink).not.toHaveBeenCalled();
  });
});
