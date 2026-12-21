import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { VocabularyImportModal } from "./VocabularyImportModal";

type TestImportFb = {
  modal: string;
  stateRef: { current: { vocabularyImportBatches: Array<{ id: string }> } };
  persistVocabularyImport: ReturnType<typeof vi.fn>;
  closeModal: ReturnType<typeof vi.fn>;
  toast: ReturnType<typeof vi.fn>;
  downloadFile?: ReturnType<typeof vi.fn>;
};

const { fb, importer } = vi.hoisted(() => ({
  fb: { current: null as unknown as TestImportFb },
  importer: { merge: vi.fn() },
}));
vi.mock("../../context/FieldbookContext", () => ({
  useFieldbook: () => fb.current,
}));
vi.mock("../../domain/vocabulary/import", () => ({
  parseVocabularyImport: (text: string) => {
    if (text === "invalid") throw new Error("Invalid snapshot version.");
    return { provider: "csv", records: [{ term: "resilient" }] };
  },
  previewVocabularyImport: () => ({
    matched: 0,
    imported: 1,
    duplicated: 0,
    missingEnrichment: 0,
    manualReviewRequired: 0,
    invalid: 0,
  }),
  mergeVocabularyImport: importer.merge,
}));
beforeEach(() => {
  fb.current = {
    modal: "vocabularyImport",
    stateRef: { current: { vocabularyImportBatches: [] } },
    persistVocabularyImport: vi.fn(async () => true),
    closeModal: vi.fn(),
    toast: vi.fn(),
  };
  importer.merge.mockReset().mockImplementation((draft: { vocabularyImportBatches: Array<{ id: string }> }) => {
    draft.vocabularyImportBatches.push({ id: "batch-1" });
    return { imported: 1 };
  });
});
afterEach(cleanup);

test("previews first and closes only after the atomic import save completes", async () => {
  let finish: (value: boolean) => void;
  fb.current.persistVocabularyImport.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(<VocabularyImportModal />);
  const user = userEvent.setup();
  expect(
    screen.getByRole("button", { name: "Import vocabulary" }),
  ).toBeDisabled();
  await user.type(
    screen.getByRole("textbox", { name: "CSV contents" }),
    "term\nresilient",
  );
  await user.click(screen.getByRole("button", { name: "Preview import" }));
  expect(screen.getByText("Matched entries")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Import vocabulary" }));
  expect(fb.current.persistVocabularyImport).toHaveBeenCalledWith(
    expect.objectContaining({ vocabularyImportBatches: [{ id: "batch-1" }] }),
    "batch-1",
    { onError: expect.any(Function) },
  );
  expect(fb.current.closeModal).not.toHaveBeenCalled();
  finish!(true);
  expect(
    await screen.findByRole("button", { name: "Import vocabulary" }),
  ).toBeEnabled();
  expect(fb.current.closeModal).toHaveBeenCalledOnce();
});

test("failed atomic import can retry the same batch without merging twice", async () => {
  fb.current.persistVocabularyImport
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(true);
  render(<VocabularyImportModal />);
  const user = userEvent.setup();
  await user.type(
    screen.getByRole("textbox", { name: "CSV contents" }),
    "term\nresilient",
  );
  await user.click(screen.getByRole("button", { name: "Preview import" }));
  await user.click(screen.getByRole("button", { name: "Import vocabulary" }));
  expect(screen.getByRole("alert")).toHaveTextContent("could not be saved");
  expect(fb.current.closeModal).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Retry import" }));
  expect(importer.merge).toHaveBeenCalledOnce();
  expect(fb.current.persistVocabularyImport).toHaveBeenCalledTimes(2);
  expect(fb.current.closeModal).toHaveBeenCalledOnce();
});

test("parser validation errors remain in the import dialog", async () => {
  render(<VocabularyImportModal />);
  const user = userEvent.setup();
  await user.type(
    screen.getByRole("textbox", { name: "CSV contents" }),
    "invalid",
  );
  await user.click(screen.getByRole("button", { name: "Preview import" }));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Invalid snapshot version.",
  );
  expect(
    screen.getByRole("button", { name: "Import vocabulary" }),
  ).toBeDisabled();
});

test("public import accepts CSV and does not offer the legacy exporter", async () => {
  render(<VocabularyImportModal />);
  expect(screen.getByRole('dialog', { name: 'Import vocabulary' })).toHaveAccessibleDescription('Choose a CSV file or paste its contents, then preview before importing.');
  expect(screen.getByLabelText('CSV vocabulary file')).toHaveAttribute('accept', '.csv,text/csv');
  expect(screen.queryByRole('link', { name: /exporter/i })).not.toBeInTheDocument();
  const user = userEvent.setup();
  await user.click(screen.getByRole('textbox', { name: 'CSV contents' }));
  await user.paste('{"records":[]}');
  await user.click(screen.getByRole('button', { name: 'Preview import' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Paste CSV vocabulary data.');
});

test("displays CSV column guide and triggers sample CSV download", async () => {
  const downloadMock = vi.fn();
  fb.current.downloadFile = downloadMock;
  render(<VocabularyImportModal />);
  expect(screen.getByText(/term/i)).toBeInTheDocument();
  expect(screen.getByText(/meaning/i)).toBeInTheDocument();
  expect(screen.getByText(/collocations/i)).toBeInTheDocument();

  const createObjSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sample-csv');
  const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  try {
    await userEvent.setup().click(screen.getByRole('button', { name: /Download sample CSV/i }));
    expect(downloadMock.mock.calls.length + clickSpy.mock.calls.length).toBeGreaterThanOrEqual(1);
  } finally {
    createObjSpy.mockRestore();
    revokeSpy.mockRestore();
    clickSpy.mockRestore();
  }
});

test("clears file input value synchronously so re-selecting the same valid or rejected file fires onChange", async () => {
  render(<VocabularyImportModal />);
  const input = document.getElementById("vocabulary-import-file") as HTMLInputElement;
  const badFile = new File(["oops"], "notes.txt", { type: "text/plain" });
  Object.defineProperty(input, "files", { configurable: true, value: [badFile] });
  const valueSetter = vi.spyOn(input, "value", "set");

  fireEvent.change(input);
  expect(valueSetter).toHaveBeenCalledWith("");
  expect(screen.getByRole("alert")).toHaveTextContent("Choose a CSV vocabulary file.");

  valueSetter.mockClear();
  const csvFile = new File(["term\nresilient"], "vocab.csv", { type: "text/csv" });
  Object.defineProperty(csvFile, "text", { value: async () => "term\nresilient" });
  Object.defineProperty(input, "files", { configurable: true, value: [csvFile] });
  fireEvent.change(input);
  expect(valueSetter).toHaveBeenCalledWith("");
  expect(await screen.findByRole("textbox", { name: "CSV contents" })).toHaveValue("term\nresilient");
});
