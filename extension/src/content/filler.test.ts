// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import React, { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fillTargets } from "./filler";
import { scanPage } from "./scanner";

class PolyfillDataTransfer {
  private readonly list: File[] = [];
  readonly items = {
    add: (file: File) => {
      this.list.push(file);
    },
  };
  get files(): FileList {
    const files = this.list;
    const fileList: Record<string | number, unknown> = {
      length: files.length,
      item: (index: number) => files[index] ?? null,
      [Symbol.iterator]: function* () {
        for (const f of files) {
          yield f;
        }
      },
    };
    files.forEach((f, idx) => {
      fileList[idx] = f;
    });
    return fileList as unknown as FileList;
  }
}

describe("fillTargets", () => {
  const originalFilesDescriptor = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "files",
  );
  const originalDataTransfer = globalThis.DataTransfer;

  beforeEach(() => {
    if (typeof globalThis.DataTransfer === "undefined") {
      (globalThis as unknown as { DataTransfer: typeof PolyfillDataTransfer }).DataTransfer =
        PolyfillDataTransfer;
      const fileStore = new WeakMap<HTMLInputElement, FileList>();
      Object.defineProperty(HTMLInputElement.prototype, "files", {
        configurable: true,
        get(this: HTMLInputElement) {
          return fileStore.get(this) ?? originalFilesDescriptor?.get?.call(this) ?? null;
        },
        set(this: HTMLInputElement, value: FileList) {
          fileStore.set(this, value);
        },
      });
    }
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    if (originalFilesDescriptor) {
      Object.defineProperty(HTMLInputElement.prototype, "files", originalFilesDescriptor);
    }
    if (typeof originalDataTransfer === "undefined") {
      delete (globalThis as { DataTransfer?: unknown }).DataTransfer;
    }
  });

  it("updates React 19 controlled inputs, textarea, select, select-multiple, checkbox, radio, date, custom dropdown, and file input", async () => {
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());

    function ControlledForm() {
      const [name, setName] = useState("");
      const [bio, setBio] = useState("");
      const [country, setCountry] = useState("");
      const [skills, setSkills] = useState<string[]>([]);
      const [relocate, setRelocate] = useState(false);
      const [auth, setAuth] = useState("");
      const [dob, setDob] = useState("");
      const [exp, setExp] = useState("");
      const [expOpen, setExpOpen] = useState(false);
      const [notice, setNotice] = useState("");
      const [noticeOpen, setNoticeOpen] = useState(false);
      const [fileName, setFileName] = useState("");

      return React.createElement(
        "form",
        { onSubmit },
        React.createElement("label", { htmlFor: "name" }, "Full name"),
        React.createElement("input", {
          id: "name",
          type: "text",
          value: name,
          onChange: (e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value),
        }),
        React.createElement("label", { htmlFor: "bio" }, "Bio"),
        React.createElement("textarea", {
          id: "bio",
          value: bio,
          onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setBio(e.target.value),
        }),
        React.createElement("label", { htmlFor: "country" }, "Country"),
        React.createElement(
          "select",
          {
            id: "country",
            value: country,
            onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setCountry(e.target.value),
          },
          React.createElement("option", { value: "" }, "Select..."),
          React.createElement("option", { value: "IN" }, "India"),
          React.createElement("option", { value: "US" }, "United States"),
        ),
        React.createElement("label", { htmlFor: "skills" }, "Skills"),
        React.createElement(
          "select",
          {
            id: "skills",
            multiple: true,
            value: skills,
            onChange: (e: React.ChangeEvent<HTMLSelectElement>) =>
              setSkills(Array.from(e.target.selectedOptions).map((o) => o.value)),
          },
          React.createElement("option", { value: "ts" }, "TypeScript"),
          React.createElement("option", { value: "py" }, "Python"),
          React.createElement("option", { value: "go" }, "Go"),
        ),
        React.createElement("label", { htmlFor: "relocate" }, "Willing to relocate"),
        React.createElement("input", {
          id: "relocate",
          type: "checkbox",
          checked: relocate,
          onChange: (e: React.ChangeEvent<HTMLInputElement>) => setRelocate(e.target.checked),
        }),
        React.createElement(
          "fieldset",
          null,
          React.createElement("legend", null, "Work authorization"),
          React.createElement(
            "label",
            null,
            React.createElement("input", {
              type: "radio",
              name: "auth",
              value: "yes",
              checked: auth === "yes",
              onChange: (e: React.ChangeEvent<HTMLInputElement>) => setAuth(e.target.value),
            }),
            "Yes",
          ),
          React.createElement(
            "label",
            null,
            React.createElement("input", {
              type: "radio",
              name: "auth",
              value: "no",
              checked: auth === "no",
              onChange: (e: React.ChangeEvent<HTMLInputElement>) => setAuth(e.target.value),
            }),
            "No",
          ),
        ),
        React.createElement("label", { htmlFor: "dob" }, "Date of birth"),
        React.createElement("input", {
          id: "dob",
          type: "date",
          value: dob,
          onChange: (e: React.ChangeEvent<HTMLInputElement>) => setDob(e.target.value),
        }),
        React.createElement(
          "button",
          {
            type: "button",
            role: "combobox",
            "aria-label": "Experience",
            "aria-expanded": expOpen,
            onClick: () => setExpOpen(true),
          },
          exp || "Choose...",
        ),
        expOpen
          ? React.createElement(
              "ul",
              { role: "listbox" },
              React.createElement(
                "li",
                {
                  role: "option",
                  "data-value": "3-5",
                  onClick: () => {
                    setExp("3-5 years");
                    setExpOpen(false);
                  },
                },
                "3-5 years",
              ),
            )
          : null,
        React.createElement(
          "button",
          {
            "aria-haspopup": "menu",
            "aria-label": "Notice period",
            "aria-expanded": noticeOpen,
            onClick: () => setNoticeOpen(true),
          },
          notice || "Pick notice",
        ),
        noticeOpen
          ? React.createElement(
              "div",
              { role: "menu" },
              React.createElement(
                "div",
                {
                  role: "menuitemradio",
                  "data-value": "30d",
                  onClick: () => {
                    setNotice("30 days");
                    setNoticeOpen(false);
                  },
                },
                "30 days",
              ),
            )
          : null,
        React.createElement("label", { htmlFor: "resume" }, "Resume"),
        React.createElement("input", {
          id: "resume",
          type: "file",
          onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
            setFileName(e.target.files?.[0]?.name ?? ""),
        }),
        React.createElement("button", { type: "submit" }, "Submit"),
        React.createElement(
          "div",
          { role: "status" },
          JSON.stringify({
            name,
            bio,
            country,
            skills,
            relocate,
            auth,
            dob,
            exp,
            notice,
            fileName,
          }),
        ),
      );
    }

    render(React.createElement(ControlledForm));
    const scan = scanPage(document, window);

    const byLabel = (label: string) =>
      scan.fields.find((f) => f.label === label || f.ariaLabel === label)!;

    const results = await fillTargets(
      [
        { fieldId: byLabel("Full name").fieldId, type: "text", value: "Rahul Shah" },
        { fieldId: byLabel("Bio").fieldId, type: "textarea", value: "Python & React engineer" },
        { fieldId: byLabel("Country").fieldId, type: "select-one", value: "India" },
        { fieldId: byLabel("Skills").fieldId, type: "select-multiple", value: "TypeScript, Go" },
        { fieldId: byLabel("Willing to relocate").fieldId, type: "checkbox", value: true },
        { fieldId: byLabel("Work authorization").fieldId, type: "radio", value: "Yes" },
        { fieldId: byLabel("Date of birth").fieldId, type: "date", value: "1996-03-14T00:00:00Z" },
        { fieldId: byLabel("Experience").fieldId, type: "custom-dropdown", value: "3-5 years" },
        { fieldId: byLabel("Notice period").fieldId, type: "custom-dropdown", value: "30 days" },
        {
          fieldId: byLabel("Resume").fieldId,
          type: "file",
          value: { documentId: "doc-1", filename: "resume.pdf" },
          file: {
            documentId: "doc-1",
            filename: "resume.pdf",
            mimeType: "application/pdf",
            base64Data: btoa("PDFDATA"),
          },
        },
      ],
      document,
    );

    expect(results.filter((r) => r.result !== "filled")).toEqual([]);
    expect(onSubmit).not.toHaveBeenCalled();

    const state = JSON.parse(screen.getByRole("status").textContent ?? "{}") as Record<
      string,
      unknown
    >;
    expect(state).toEqual({
      name: "Rahul Shah",
      bio: "Python & React engineer",
      country: "IN",
      skills: ["ts", "go"],
      relocate: true,
      auth: "yes",
      dob: "1996-03-14",
      exp: "3-5 years",
      notice: "30 days",
      fileName: "resume.pdf",
    });
  });

  it("skips password fields and null values, and formats text date fields", async () => {
    document.body.innerHTML = `
      <form>
        <input data-af-id="af-1" type="password" value="keep" />
        <input data-af-id="af-2" type="text" placeholder="DD/MM/YYYY" />
        <input data-af-id="af-3" type="text" />
        <div data-af-id="af-4" contenteditable="true"></div>
        <span id="beta-lbl">Beta Option</span>
        <input data-af-id="af-5" type="radio" name="r" value="a" />
        <input data-af-id="af-5" type="radio" name="r" value="b" aria-labelledby="beta-lbl" />
      </form>
    `;

    const results = await fillTargets(
      [
        { fieldId: "af-1", type: "password", value: "hack" },
        { fieldId: "af-2", type: "text", value: "1996-03-14T10:30:00Z", dateFormatHint: "DD/MM/YYYY" },
        { fieldId: "af-3", type: "text", value: null },
        { fieldId: "af-4", type: "contenteditable", value: "Formatted bio" },
        { fieldId: "af-5", type: "radio", value: "Beta Option" },
      ],
      document,
    );

    expect(results[0]).toEqual({
      fieldId: "af-1",
      finalValue: null,
      edited: false,
      result: "skipped",
      error: "Password fields are not auto-filled",
    });
    expect((document.querySelector('[data-af-id="af-1"]') as HTMLInputElement).value).toBe("keep");
    expect(results[1]).toMatchObject({ result: "filled", finalValue: "14/03/1996" });
    expect(results[2]).toMatchObject({ result: "skipped", finalValue: null, error: null });
    expect(results[3]).toMatchObject({ result: "filled", finalValue: "Formatted bio" });
    expect(results[4]).toMatchObject({ result: "filled", finalValue: "b" });
  });

  it("rejects disabled options, disabled/readonly fields, invalid base64 without aborting later targets, and custom dropdown timeout with fake timers", async () => {
    vi.useFakeTimers();

    document.body.innerHTML = `
      <form>
        <select data-af-id="af-1">
          <optgroup label="Disabled group" disabled>
            <option value="XX">Hidden Country</option>
          </optgroup>
          <option value="IN" disabled>India</option>
        </select>
        <select data-af-id="af-2" multiple>
          <option value="ts">TypeScript</option>
        </select>
        <button data-af-id="af-3" type="button" role="combobox">Pick</button>
        <input data-af-id="af-4" type="text" disabled />
        <input data-af-id="af-5" type="text" readonly />
        <input data-af-id="af-6" type="file" />
        <input data-af-id="af-7" type="date" />
        <input data-af-id="af-8" type="text" />
      </form>
    `;

    const fillPromise = fillTargets(
      [
        { fieldId: "af-1", type: "select-one", value: "India" },
        { fieldId: "af-2", type: "select-multiple", value: "TypeScript, Unknown" },
        { fieldId: "af-3", type: "custom-dropdown", value: "Missing" },
        { fieldId: "af-4", type: "text", value: "nope" },
        { fieldId: "af-5", type: "text", value: "nope" },
        {
          fieldId: "af-6",
          type: "file",
          value: { documentId: "d1", filename: "bad.pdf" },
          file: {
            documentId: "d1",
            filename: "bad.pdf",
            mimeType: "application/pdf",
            base64Data: "!!!not-valid-base64!!!",
          },
        },
        { fieldId: "af-7", type: "date", value: "not-a-date" },
        { fieldId: "af-8", type: "text", value: "Still continues" },
      ],
      document,
      { customDropdownTimeoutMs: 800 },
    );

    await vi.advanceTimersByTimeAsync(900);
    const results = await fillPromise;

    expect(results[0]).toMatchObject({ result: "failed", error: "Option not found" });
    expect(results[1]).toMatchObject({ result: "failed", error: "Option not found" });
    expect(results[2]).toMatchObject({ result: "failed", error: "Option not found after open" });
    expect(results[3]).toMatchObject({ result: "failed", error: "Field is disabled or read-only" });
    expect(results[4]).toMatchObject({ result: "failed", error: "Field is disabled or read-only" });
    expect(results[5]?.result).toBe("failed");
    expect(results[6]).toMatchObject({ result: "failed", error: "Value rejected by input" });
    expect(results[7]).toMatchObject({ result: "filled", finalValue: "Still continues" });
  });
});
