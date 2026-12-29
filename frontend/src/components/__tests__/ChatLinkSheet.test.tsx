import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchWhatsAppLink = vi.fn();
const createWhatsAppLinkCode = vi.fn();
const unlinkWhatsApp = vi.fn();
const fetchTelegramLink = vi.fn();
const unlinkTelegram = vi.fn();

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

vi.mock("../../services/telegramApi", async () => {
  const actual = await vi.importActual<typeof import("../../services/telegramApi")>(
    "../../services/telegramApi"
  );
  return {
    ...actual,
    fetchTelegramLink: () => fetchTelegramLink(),
    unlinkTelegram: () => unlinkTelegram(),
  };
});

import { ChatLinkSheet } from "../ChatLinkSheet";

const telegramOff = { linked: false, chat: null, configured: false };
const telegramOn = { linked: false, chat: null, configured: true };
const whatsappOff = { linked: false, phone: null, code_expires_at: null, configured: false };
const whatsappOn = { linked: false, phone: null, code_expires_at: null, configured: true };

describe("ChatLinkSheet", () => {
  beforeEach(() => {
    fetchWhatsAppLink.mockReset();
    createWhatsAppLinkCode.mockReset();
    unlinkWhatsApp.mockReset();
    fetchTelegramLink.mockReset();
    unlinkTelegram.mockReset();
    fetchWhatsAppLink.mockResolvedValue(whatsappOff);
    fetchTelegramLink.mockResolvedValue(telegramOn);
  });

  it("renders nothing while closed", () => {
    render(<ChatLinkSheet open={false} onClose={() => {}} />);
    expect(screen.queryByRole("dialog", { name: "חיבור לבוט" })).not.toBeInTheDocument();
  });

  it("lists only Telegram while WhatsApp is not configured", async () => {
    render(<ChatLinkSheet open onClose={() => {}} />);

    expect(await screen.findByText("טלגרם")).toBeInTheDocument();
    expect(screen.queryByText("וואטסאפ")).not.toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "צור קוד" })).toBeInTheDocument();
  });

  it("adds WhatsApp to the list once it is configured", async () => {
    fetchWhatsAppLink.mockResolvedValue(whatsappOn);
    render(<ChatLinkSheet open onClose={() => {}} />);

    expect(await screen.findByText("וואטסאפ")).toBeInTheDocument();
    expect(screen.getByText("טלגרם")).toBeInTheDocument();
  });

  it("keeps the sheet usable when one channel is not served by the backend", async () => {
    fetchWhatsAppLink.mockRejectedValue(new Error("404"));
    render(<ChatLinkSheet open onClose={() => {}} />);

    expect(await screen.findByText("טלגרם")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "צור קוד" })).toBeInTheDocument();
  });

  it("shows the code once it is created, with the Telegram instruction", async () => {
    createWhatsAppLinkCode.mockResolvedValue({
      code: "483920",
      expires_at: new Date(Date.now() + 600_000).toISOString(),
    });
    render(<ChatLinkSheet open onClose={() => {}} />);

    fireEvent.click(await screen.findByRole("button", { name: "צור קוד" }));

    expect(await screen.findByText("483920")).toBeInTheDocument();
    expect(screen.getByText(/שלח את הקוד לבוט בטלגרם/)).toBeInTheDocument();
    expect(createWhatsAppLinkCode).toHaveBeenCalledTimes(1);
  });

  it("offers the one-tap Telegram deep link carrying the code", async () => {
    createWhatsAppLinkCode.mockResolvedValue({
      code: "483920",
      expires_at: new Date(Date.now() + 600_000).toISOString(),
    });
    render(<ChatLinkSheet open onClose={() => {}} />);

    fireEvent.click(await screen.findByRole("button", { name: "צור קוד" }));

    const deepLink = await screen.findByRole("link", { name: /פתח את טלגרם עם הקוד/ });
    expect(deepLink).toHaveAttribute("href", "https://t.me/calorie_uriel_bot?start=483920");
  });

  it("keeps the copy-paste path for a channel without a deep link", async () => {
    fetchWhatsAppLink.mockResolvedValue(whatsappOn);
    createWhatsAppLinkCode.mockResolvedValue({
      code: "483920",
      expires_at: new Date(Date.now() + 600_000).toISOString(),
    });
    render(<ChatLinkSheet open onClose={() => {}} />);

    fireEvent.click(await screen.findByRole("button", { name: "צור קוד" }));

    expect(await screen.findByText("483920")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "העתק" })).toBeInTheDocument();
  });

  it("shows a linked Telegram chat and unlinks after confirmation", async () => {
    fetchTelegramLink.mockResolvedValue({ linked: true, chat: "••••7727", configured: true });
    unlinkTelegram.mockResolvedValue(telegramOn);
    vi.spyOn(window, "confirm").mockReturnValue(true);

    render(<ChatLinkSheet open onClose={() => {}} />);

    expect(await screen.findByText(/מחובר ••••7727/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "נתק את טלגרם" }));

    await waitFor(() => expect(unlinkTelegram).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("button", { name: "צור קוד" })).toBeInTheDocument();
  });

  it("shows the linked WhatsApp number", async () => {
    fetchWhatsAppLink.mockResolvedValue({
      linked: true,
      phone: "••••1234",
      code_expires_at: null,
      configured: true,
    });
    render(<ChatLinkSheet open onClose={() => {}} />);

    const whatsappRow = (await screen.findByText("וואטסאפ")).closest("li") as HTMLElement;
    expect(within(whatsappRow).getByText(/מחובר ••••1234/)).toBeInTheDocument();
    expect(
      within(whatsappRow).getByRole("button", { name: "נתק את וואטסאפ" })
    ).toBeInTheDocument();
  });

  it("says so when no channel is configured", async () => {
    fetchTelegramLink.mockResolvedValue(telegramOff);
    render(<ChatLinkSheet open onClose={() => {}} />);

    expect(await screen.findByText(/הבוט עוד לא מוגדר/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "צור קוד" })).not.toBeInTheDocument();
  });
});
