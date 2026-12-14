const PICKER_API_SRC = "https://apis.google.com/js/api.js";

export interface PickedSpreadsheet {
  id: string;
  name: string;
}

export interface PickOptions {
  fileId?: string;
}

export function isSpreadsheetId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]+$/.test(value);
}

export function spreadsheetIdFromUrl(input: string): string | undefined {
  const text = input.trim();
  if (/[\\\s]/.test(text)) return undefined;
  // Match the canonical address bar URL, not shared redirects, published links, or /copy links.
  return /^https:\/\/docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]+)(?:\/edit)?\/?(?:[?#].*)?$/.exec(text)?.[1];
}

export const WRONG_SPREADSHEET =
  "You did not select the spreadsheet from that link. Try again and select your copy.";

export interface PickerDependencies {
  loadPicker?: () => Promise<void>;
  appId?: string;
  developerKey?: string;
}

interface PickerDoc {
  id: string;
  name: string;
}

interface PickerCallbackData {
  action?: string;
  docs?: PickerDoc[];
}

interface PickerView {
  setFileIds?: (ids: string) => void;
  setMode?: (mode: unknown) => void;
}

interface PickerBuilderLike {
  addView(view: PickerView): PickerBuilderLike;
  setOAuthToken(token: string): PickerBuilderLike;
  setAppId(appId: string): PickerBuilderLike;
  setDeveloperKey(key: string): PickerBuilderLike;
  setCallback(callback: (data: PickerCallbackData) => void): PickerBuilderLike;
  build(): { setVisible(visible: boolean): void };
}

interface PickerNamespace {
  Action: { PICKED: string; CANCEL: string; ERROR?: string };
  ViewId: { SPREADSHEETS: unknown };
  DocsViewMode?: { LIST: unknown };
  DocsView: new (viewId: unknown) => PickerView;
  PickerBuilder: new () => PickerBuilderLike;
}

function readPicker(): PickerNamespace | undefined {
  const candidate: unknown = Reflect.get(globalThis, "google");
  if (!candidate || typeof candidate !== "object") return undefined;
  // The Picker script installs this well-known global namespace.
  const google = candidate as { picker?: PickerNamespace };
  return google.picker;
}

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.head.append(script);
  });
}

async function loadPickerScript(): Promise<void> {
  if (readPicker()) return;
  await loadScript(PICKER_API_SRC);
  await new Promise<void>((resolve, reject) => {
    const candidate: unknown = Reflect.get(globalThis, "gapi");
    if (!candidate || typeof candidate !== "object" || !("load" in candidate)) {
      reject(new Error("Google API loader is not available"));
      return;
    }
    const load = candidate.load;
    if (typeof load !== "function") {
      reject(new Error("Google API loader is not available"));
      return;
    }
    load.call(candidate, "picker", {
      callback: () => resolve(),
      onerror: () => reject(new Error("Failed to load Google Picker")),
    });
  });
}

export async function pickSpreadsheet(
  token: string,
  options: PickOptions = {},
  dependencies: PickerDependencies = {},
): Promise<PickedSpreadsheet | null> {
  if (options.fileId !== undefined && !isSpreadsheetId(options.fileId)) {
    throw new Error("Invalid spreadsheet ID. Copy the URL from your spreadsheet and try again.");
  }
  await (dependencies.loadPicker ?? loadPickerScript)();
  const picker = readPicker();
  if (!picker) throw new Error("Google Picker is not loaded");

  const appId = dependencies.appId ?? import.meta.env.VITE_GOOGLE_APP_ID;
  const developerKey = dependencies.developerKey ?? import.meta.env.VITE_GOOGLE_API_KEY;
  if (!appId || !developerKey) {
    throw new Error("Google Picker needs VITE_GOOGLE_APP_ID and VITE_GOOGLE_API_KEY");
  }

  const view = new picker.DocsView(picker.ViewId.SPREADSHEETS);
  // The drive.file token may not grant thumbnail access before selection.
  if (picker.DocsViewMode) view.setMode?.(picker.DocsViewMode.LIST);
  if (options.fileId !== undefined) {
    if (typeof view.setFileIds !== "function") {
      throw new Error("This Google Picker cannot find a sheet by link. Use Browse Google Drive and select your copy.");
    }
    view.setFileIds(options.fileId);
  }

  const builder = new picker.PickerBuilder();
  builder.setOAuthToken(token);
  builder.setAppId(appId);
  builder.setDeveloperKey(developerKey);
  builder.addView(view);

  const { promise, resolve, reject } = Promise.withResolvers<PickedSpreadsheet | null>();
  builder.setCallback((data) => {
    if (data.action === picker.Action.PICKED) {
      const doc = data.docs?.[0];
      if (data.docs?.length !== 1 || !doc || !isSpreadsheetId(doc.id)) {
        reject(new Error("Google Picker did not return one spreadsheet. Try again and select your copy."));
      } else if (options.fileId !== undefined && doc.id !== options.fileId) {
        reject(new Error(WRONG_SPREADSHEET));
      } else {
        resolve({ id: doc.id, name: doc.name });
      }
    } else if (data.action === picker.Action.CANCEL) {
      resolve(null);
    } else if (data.action && data.action === picker.Action.ERROR) {
      reject(new Error("Google Picker reported an error. Check your Google account and try again."));
    }
  });
  builder.build().setVisible(true);
  return promise;
}
