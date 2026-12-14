import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { PeopleView } from "./PeopleView";
import { fakeGoogle, openWorkspace, workspaceOf } from "./test-support";

it("peopleViewSearchAndLatestAssessment", async () => {
  const api = fakeGoogle({
    grid: [
      ["Name", "Email"],
      ["Ada", "ada@example.test"],
      ["Grace", "grace@example.test"],
    ],
  });
  const store = await openWorkspace(api);
  const ada = workspaceOf(store).people.find((person) => person.name === "Ada");
  if (!ada) throw new Error("Ada did not load");
  await store.actions.addLog({
    personId: ada.id,
    organizerId: null,
    date: "2026-12-01",
    notes: "Older conversation",
    assessment: 2,
  });
  await store.actions.addLog({
    personId: ada.id,
    organizerId: null,
    date: "2026-12-08",
    notes: "Newer conversation",
    assessment: 5,
  });
  const grace = workspaceOf(store).people.find((person) => person.name === "Grace");
  if (!grace) throw new Error("Grace did not load");
  // Row order: an assessed log, then a later unassessed one, then an earlier assessment.
  await store.actions.addLog({
    personId: grace.id,
    organizerId: null,
    date: "2026-12-01",
    notes: "First",
    assessment: 5,
  });
  await store.actions.addLog({
    personId: grace.id,
    organizerId: null,
    date: "2026-12-08",
    notes: "No assessment yet",
    assessment: null,
  });
  await store.actions.addLog({
    personId: grace.id,
    organizerId: null,
    date: "2026-12-05",
    notes: "Out of order",
    assessment: 2,
  });

  render(
    <PeopleView
      workspace={workspaceOf(store)}
      canEdit
      onOpenPerson={vi.fn()}
      onAddPerson={vi.fn()}
    />,
  );

  const adaRow = screen.getByRole("row", { name: /Ada/ });
  expect(within(adaRow).getByText("Opposed")).toBeTruthy();
  expect(within(adaRow).getByText("2026-12-08")).toBeTruthy();

  const graceRow = screen.getByRole("row", { name: /Grace/ });
  expect(within(graceRow).getByText("Supporter")).toBeTruthy();
  expect(within(graceRow).getByText("2026-12-08")).toBeTruthy();

  const search = screen.getByLabelText("Search people");
  fireEvent.change(search, { target: { value: "grace" } });
  expect(screen.queryByRole("row", { name: /Ada/ })).toBeNull();
  expect(screen.getByRole("row", { name: /Grace/ })).toBeTruthy();

  fireEvent.change(search, { target: { value: "ada@example.test" } });
  expect(screen.getByRole("row", { name: /Ada/ })).toBeTruthy();
  expect(screen.queryByRole("row", { name: /Grace/ })).toBeNull();
});

it("emptyRosterLinksToAddPersonAndImport", async () => {
  const store = await openWorkspace(fakeGoogle({ grid: [["Name", "Email"]] }));
  const onImport = vi.fn();
  const onAddPerson = vi.fn();
  render(
    <PeopleView workspace={workspaceOf(store)} canEdit onOpenPerson={vi.fn()} onAddPerson={onAddPerson} onImport={onImport} />,
  );

  fireEvent.click(screen.getByRole("button", { name: "Add a person" }));
  expect(onAddPerson).toHaveBeenCalledOnce();

  fireEvent.click(screen.getByRole("button", { name: "import a CSV" }));
  expect(onImport).toHaveBeenCalledOnce();
});
