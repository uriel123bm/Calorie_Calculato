import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const listChatMessages = vi.hoisted(() => vi.fn());
const sendChatMessage = vi.hoisted(() => vi.fn());
const markChatRead = vi.hoisted(() => vi.fn());

vi.mock("../../services/coachApi", () => ({
  listChatMessages,
  sendChatMessage,
  markChatRead,
}));

import { CoachChat } from "./CoachChat";

const PRESETS = [{ icon: "restaurant", label: "דיווח תזונה", text: "אל תשכח/י לדווח על הארוחות" }];

function msg(over: Record<string, unknown> = {}) {
  return {
    id: "m1",
    relationship_id: "rel1",
    sender_user_id: "u1",
    body: "שלום",
    created_at: "2026-12-09T10:00:00Z",
    read_at: null,
    mine: false,
    ...over,
  };
}

describe("CoachChat", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    markChatRead.mockResolvedValue(undefined);
    sendChatMessage.mockResolvedValue(msg({ id: "m2", body: "תשובה", mine: true }));
  });

  it("shows both sides of the conversation", async () => {
    listChatMessages.mockResolvedValue([
      msg({ id: "m1", body: "איך הולך?", mine: false }),
      msg({ id: "m2", body: "הולך מעולה", mine: true }),
    ]);

    render(<CoachChat relationshipId="rel1" counterpartName="דני" role="coach" />);

    expect(await screen.findByText("איך הולך?")).toBeInTheDocument();
    expect(screen.getByText("הולך מעולה")).toBeInTheDocument();
    expect(listChatMessages).toHaveBeenCalledWith("rel1");
  });

  it("marks the other side's messages as read and reports the activity", async () => {
    const onActivity = vi.fn();
    listChatMessages.mockResolvedValue([msg({ id: "m1", body: "הודעה חדשה", mine: false })]);

    render(
      <CoachChat relationshipId="rel1" counterpartName="דני" role="coach" onActivity={onActivity} />
    );

    await waitFor(() => expect(markChatRead).toHaveBeenCalledWith("rel1"));
    expect(onActivity).toHaveBeenCalled();
  });

  it("does not mark my own messages as read", async () => {
    listChatMessages.mockResolvedValue([msg({ id: "m1", body: "שלי", mine: true })]);

    render(<CoachChat relationshipId="rel1" counterpartName="דני" role="coach" />);

    await screen.findByText("שלי");
    expect(markChatRead).not.toHaveBeenCalled();
  });

  it("sends the typed message and clears the composer", async () => {
    listChatMessages.mockResolvedValue([]);

    render(<CoachChat relationshipId="rel1" counterpartName="דני" role="coach" />);

    const box = await screen.findByLabelText("הודעה חדשה");
    fireEvent.change(box, { target: { value: "מה עם האימון?" } });
    fireEvent.click(screen.getByLabelText("שלח הודעה"));

    await waitFor(() =>
      expect(sendChatMessage).toHaveBeenCalledWith("rel1", "מה עם האימון?")
    );
    expect(await screen.findByText("תשובה")).toBeInTheDocument();
    expect((box as HTMLTextAreaElement).value).toBe("");
  });

  it("fills the composer from a preset instead of sending straight away", async () => {
    listChatMessages.mockResolvedValue([]);

    render(
      <CoachChat relationshipId="rel1" counterpartName="דני" role="coach" presets={PRESETS} />
    );

    fireEvent.click(await screen.findByRole("button", { name: /דיווח תזונה/ }));

    expect((screen.getByLabelText("הודעה חדשה") as HTMLTextAreaElement).value).toBe(
      "אל תשכח/י לדווח על הארוחות"
    );
    expect(sendChatMessage).not.toHaveBeenCalled();
  });

  it("keeps the draft and shows the server error when sending fails", async () => {
    listChatMessages.mockResolvedValue([]);
    sendChatMessage.mockRejectedValue({ response: { data: { detail: "השיחה הזו הסתיימה" } } });

    render(<CoachChat relationshipId="rel1" counterpartName="דני" role="coach" />);

    const box = await screen.findByLabelText("הודעה חדשה");
    fireEvent.change(box, { target: { value: "הודעה" } });
    fireEvent.click(screen.getByLabelText("שלח הודעה"));

    expect(await screen.findByRole("alert")).toHaveTextContent("השיחה הזו הסתיימה");
    expect((box as HTMLTextAreaElement).value).toBe("הודעה");
  });

  it("explains the empty conversation to each side", async () => {
    listChatMessages.mockResolvedValue([]);

    render(<CoachChat relationshipId="rel1" counterpartName="דני" role="coach" />);

    expect(await screen.findByText(/הודעה כאן מגיעה לאפליקציה/)).toBeInTheDocument();
  });
});
