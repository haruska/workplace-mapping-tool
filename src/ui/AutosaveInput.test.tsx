import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AutosaveDate } from "./AutosaveInput";

afterEach(cleanup);

it("keeps a required date field editable without calendar-only mode", () => {
  const save = vi.fn().mockResolvedValue(undefined);
  render(
    <label>
      Start
      <AutosaveDate value="12/5/2026" required onSave={save} />
    </label>,
  );
  const input = screen.getByLabelText<HTMLInputElement>("Start");
  expect(input.type).toBe("text");

  fireEvent.change(input, { target: { value: "12/6/2026" } });
  fireEvent.blur(input);
  expect(save).toHaveBeenCalledWith("12/6/2026");
});
