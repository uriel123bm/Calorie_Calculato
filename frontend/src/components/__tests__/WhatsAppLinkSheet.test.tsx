import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchWhatsAppLink = vi.fn();
const createWhatsAppLinkCode = vi.fn();
const unlinkWhatsApp = vi.fn();

vi.mock("../../services/whatsappApi", async () => {
  const actual = await vi.importActual<typeof import("../../services/whatsappApi")>(
    "../../services/whatsappApi"
  );
  return {
    ...actual,
    fetchWhatsAppLink: () => fetchWhatsAppLink(),
    createWhatsAppLinkCode: () => createWhatsAppLinkCode(),
    unlinkWhatsApp: () => unlinkWhatsApp(),
  };
});

import { WhatsAppLinkSheet } from "../WhatsAppLinkSheet";

describe("WhatsAppLinkSheet", () => {
  beforeEach(() => {
    fetchWhatsAppLink.mockReset();
    createWhatsAppLinkCode.mockReset();
    unlinkWhatsApp.mockReset();
  });

  it("renders nothing while closed", () => {
    render(<WhatsAppLinkSheet open={false} onClose={() => {}} />);
    expect(screen.queryByRole("dialog", { name: "חיבור לוואטסאפ" })).not.toBeInTheDocument();
  });

  it("shows the create-code button for an unlinked account", async () => {
    fetchWhatsAppLink.mockResolvedValue({ linked: false, phone: null, code_expires_at: null });
    render(<WhatsAppLinkSheet open onClose={() => {}} />);

    expect(await screen.findByRole("button", { name: "צור קוד" })).toBeInTheDocument();
  });

  it("shows the code once it is created", async () => {
    fetchWhatsAppLink.mockResolvedValue({ linked: false, phone: null, code_expires_at: null });
    createWhatsAppLinkCode.mockResolvedValue({
      code: "483920",
      expires_at: new Date(Date.now() + 600_000).toISOString(),
    });
    render(<WhatsAppLinkSheet open onClose={() => {}} />);

    fireEvent.click(await screen.findByRole("button", { name: "צור קוד" }));

    expect(await screen.findByText("483920")).toBeInTheDocument();
    expect(createWhatsAppLinkCode).toHaveBeenCalledTimes(1);
  });

  it("shows the linked number and unlinks after confirmation", async () => {
    fetchWhatsAppLink.mockResolvedValue({ linked: true, phone: "••••7727", code_expires_at: null });
    unlinkWhatsApp.mockResolvedValue({ linked: false, phone: null, code_expires_at: null });
    vi.spyOn(window, "confirm").mockReturnValue(true);

    render(<WhatsAppLinkSheet open onClose={() => {}} />);

    expect(await screen.findByText(/מחובר למספר/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "נתק את המספר" }));

    await waitFor(() => expect(unlinkWhatsApp).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("button", { name: "צור קוד" })).toBeInTheDocument();
  });
});
