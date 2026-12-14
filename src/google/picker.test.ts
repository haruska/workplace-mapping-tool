import { beforeEach, describe, expect, it } from "vitest";
import { pickSpreadsheet, spreadsheetIdFromUrl } from "./picker";

interface PickerData {
  action?: string;
  docs?: Array<{ id: string; name: string }>;
}

class FakeView {
  fileIds: string | undefined;
  viewId: unknown;

  constructor(viewId: unknown) {
    this.viewId = viewId;
  }

  setFileIds(ids: string): void {
    this.fileIds = ids;
  }

}

class FakeBuilder {
  view: FakeView | null = null;
  callback: ((data: PickerData) => void) | null = null;
  token: string | undefined;
  appId: string | undefined;
  developerKey: string | undefined;

  addView(view: FakeView): this {
    this.view = view;
    return this;
  }

  setOAuthToken(token: string): this {
    this.token = token;
    return this;
  }

  setAppId(appId: string): this {
    this.appId = appId;
    return this;
  }

  setDeveloperKey(key: string): this {
    this.developerKey = key;
    return this;
  }

  setCallback(callback: (data: PickerData) => void): this {
    this.callback = callback;
    return this;
  }

  build(): { setVisible: (visible: boolean) => void } {
    built = this;
    return { setVisible: () => {} };
  }
}

let built: FakeBuilder | null = null;
const config = { loadPicker: async () => {}, appId: "app-1", developerKey: "key-1" };

function installPicker(withoutSetFileIds = false): void {
  built = null;
  class DocsView extends FakeView {
    constructor(viewId: unknown) {
      super(viewId);
    }
  }
  if (withoutSetFileIds) {
    Object.defineProperty(DocsView.prototype, "setFileIds", { value: undefined });
  }
  Reflect.set(globalThis, "google", {
    picker: {
      Action: { PICKED: "picked", CANCEL: "cancel" },
      ViewId: { SPREADSHEETS: "spreadsheets" },
      DocsView,
      PickerBuilder: FakeBuilder,
    },
  });
}

beforeEach(() => {
  Reflect.deleteProperty(globalThis, "google");
});

it.each([
  "https://docs.google.com/spreadsheets/d/e/some-id/pubhtml",
  "https://docs.google.com/spreadsheets/d/a,b/edit",
  "https://docs.google.com/spreadsheets/d/a%2Fb/edit",
  "https://docs.google.com/spreadsheets/d/abc/copy",
  "https://docs.google.com@other.example/spreadsheets/d/abc/edit",
  "https://drive.google.com/open?id=abc",
  "http://docs.google.com/spreadsheets/d/abc/edit",
  "abc", "",
])("rejects noncanonical input %j", (input) => {
  expect(spreadsheetIdFromUrl(input)).toBeUndefined();
});

it("accepts address-bar links and ignores query and tab fragments", () => {
  expect(spreadsheetIdFromUrl(" https://docs.google.com/spreadsheets/d/AbC_d-1/edit?usp=sharing#gid=123 ")).toBe("AbC_d-1");
});

describe("pickSpreadsheet", () => {
  it("filters by file ID and resolves only after a PICKED callback", async () => {
    installPicker();
    const picking = pickSpreadsheet(
      "token-1",
      { fileId: "file-1" },
      { loadPicker: async () => {}, appId: "app-1", developerKey: "key-1" },
    );

    await Promise.resolve();

    expect(built?.view?.fileIds).toBe("file-1");
    expect(built?.token).toBe("token-1");
    expect(built?.appId).toBe("app-1");
    expect(built?.developerKey).toBe("key-1");

    built?.callback?.({ action: "loaded", docs: [{ id: "different-file", name: "Other" }] });
    built?.callback?.({ action: "picked", docs: [{ id: "file-1", name: "Workplace" }] });
    await expect(picking).resolves.toEqual({ id: "file-1", name: "Workplace" });
  });

  it("resolves null when the picker is cancelled", async () => {
    installPicker();
    const picking = pickSpreadsheet(
      "token-1",
      {},
      { loadPicker: async () => {}, appId: "app-1", developerKey: "key-1" },
    );
    await Promise.resolve();

    built?.callback?.({ action: "cancel" });

    await expect(picking).resolves.toBeNull();
  });

  it("rejects a different selected file", async () => {
    installPicker();
    const picking = pickSpreadsheet("token-1", { fileId: "file-1" }, config);
    await Promise.resolve();
    built?.callback?.({ action: "picked", docs: [{ id: "different-file", name: "Other" }] });
    await expect(picking).rejects.toThrow(/did not select the spreadsheet from that link/i);
  });

  it("requires explicit fallback when the Google library has no ID filter", async () => {
    installPicker(true);
    await expect(pickSpreadsheet("token-1", { fileId: "file-1" }, config)).rejects.toThrow(/browse Google Drive/i);
    expect(built).toBeNull();
  });

  it("does not pass an ID list to the single-file Picker", async () => {
    installPicker();
    await expect(pickSpreadsheet("token-1", { fileId: "file-1,file-2" }, config)).rejects.toThrow(/invalid spreadsheet id/i);
  });

  it("does not open an empty or multi-file selection", async () => {
    const doc = { id: "file-1", name: "Workplace" };
    for (const docs of [[], [doc, { id: "file-2", name: "Other" }]]) {
      installPicker();
      const picking = pickSpreadsheet("token-1", {}, config);
      await Promise.resolve();
      built?.callback?.({ action: "picked", docs });
      await expect(picking).rejects.toThrow(/did not return one spreadsheet/i);
    }
  });
});
