import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { Landing } from "./Landing";

it("landing offers a single sign-in action", () => {
  const onSignIn = vi.fn();
  render(<Landing signedIn={false} onSignIn={onSignIn} />);

  const buttons = screen.getAllByRole("button");
  expect(buttons).toHaveLength(1);
  fireEvent.click(buttons[0]);
  expect(onSignIn).toHaveBeenCalledOnce();
});
