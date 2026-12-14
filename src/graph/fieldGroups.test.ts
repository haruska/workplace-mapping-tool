import { expect, it } from "vitest";
import { fieldGroupId, parseFieldGroupId } from "../model/fieldGroup";
import { createStore } from "../sync/store";
import { fakeGoogle, file, openWorkspace, workspaceOf } from "../ui/test-support";
import { toFlow } from "./toFlow";

async function teams() {
  const api = fakeGoogle({
    grid: [
      ["Name", "Team"],
      ["Ada", "Sales"],
      ["Grace", "Support"],
    ],
    validations: {
      1: {
        condition: {
          type: "ONE_OF_LIST",
          values: [{ userEnteredValue: "Sales" }, { userEnteredValue: "Support" }],
        },
      },
    },
  });
  const store = await openWorkspace(api, { name: "Name" });
  return { api, store };
}

it("round-trips field and value through the subject ID", () => {
  const id = fieldGroupId('Dept "A", ok', "Night: shift");
  expect(parseFieldGroupId(id)).toEqual({ field: 'Dept "A", ok', value: "Night: shift" });
  expect(parseFieldGroupId("00000000-0000-4000-8000-000000000001")).toBeNull();
  expect(parseFieldGroupId('field-group:["Team"]')).toBeNull();
  expect(parseFieldGroupId("field-group:not json")).toBeNull();
});

it("places a field group on a graph, connects it, and reloads it without issues", async () => {
  const { api, store } = await teams();
  const ws = workspaceOf(store);
  const graphId = ws.graphs[0].id;
  const sales = fieldGroupId("Team", "Sales");

  const groupNode = (await store.actions.addNode(graphId, sales, 400, 80))!;
  const adaNode = (await store.actions.addNode(graphId, ws.people[0].id, 0, 0))!;
  const edge = (await store.actions.addEdge(graphId, groupNode, adaNode))!;
  expect(store.get().saving).toBe("saved");

  const fresh = createStore(api, file);
  await fresh.actions.reload();
  const saved = workspaceOf(fresh);
  expect(saved.issues).toEqual([]);
  expect(saved.nodes.find((node) => node.id === groupNode)?.subjectId).toBe(sales);
  expect(saved.edges.map((row) => row.id)).toContain(edge);

  const nodesTab = api.getGrid(file, saved.settings.tabs.nodes);
  const nameColumn = nodesTab[0].indexOf("Name");
  expect(nodesTab.some((row) => row[nameColumn] === "Team: Sales")).toBe(true);

  const flowNode = toFlow(saved, graphId).nodes.find((node) => node.id === groupNode);
  expect(flowNode?.data).toMatchObject({ kind: "group", subject: { name: "Team: Sales" } });
  expect(toFlow(saved, graphId).edges.map((row) => row.id)).toEqual([edge]);
});

it("refuses placing the same field group twice on one graph", async () => {
  const { store } = await teams();
  const graphId = workspaceOf(store).graphs[0].id;
  const support = fieldGroupId("Team", "Support");
  await store.actions.addNode(graphId, support, 0, 0);
  await store.actions.addNode(graphId, support, 10, 10);
  expect(workspaceOf(store).nodes.filter((node) => node.subjectId === support)).toHaveLength(1);
});
