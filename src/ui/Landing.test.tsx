import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { Landing } from "./Landing";

it("landingShowsPrivacySentence", () => {
  const onSignIn = vi.fn();
  render(<Landing signedIn={false} onSignIn={onSignIn} />);

  const sentence = screen.getByText(/plain text in your Google Sheet/);
  expect(sentence.textContent).toMatch(/readable by Google/);
  expect(sentence.textContent).toMatch(/anyone the sheet is shared with/);
  expect(sentence.textContent).toMatch(/personal Google account/);

  fireEvent.click(screen.getByRole("button", { name: "Sign in with Google" }));
  expect(onSignIn).toHaveBeenCalledOnce();
});
