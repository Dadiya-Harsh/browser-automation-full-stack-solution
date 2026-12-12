// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AF_ID_ATTR, MAX_FIELDS, MAX_OPTIONS, MAX_TEXT_LENGTH, scanPage } from "./scanner";

describe("scanPage", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    document.title = "Candidate Application";
  });

  it("collects visible enabled fields and skips hidden, disabled, readonly, and non-data inputs", () => {
    document.body.innerHTML = `
      <form>
        <h1>Add Candidate</h1>
        <label for="full-name">Full name</label>
        <input id="full-name" name="fullName" type="text" placeholder="Jane Doe" required />

        <input type="hidden" name="csrf" value="abc" />
        <input type="submit" value="Submit" />
        <input type="button" value="Cancel" />
        <input type="reset" value="Reset" />
        <input type="image" alt="Go" />

        <label for="disabled-field">Disabled</label>
        <input id="disabled-field" type="text" disabled />

        <label for="readonly-field">Readonly</label>
        <input id="readonly-field" type="text" readonly />

        <div style="display: none">
          <input id="disp-none" type="text" />
        </div>
        <input id="vis-hidden" type="text" style="visibility: hidden" />
        <input id="aria-hidden" type="text" aria-hidden="true" />
        <input id="attr-hidden" type="text" hidden />
      </form>
    `;

    const result = scanPage(document, window);

    expect(result.page.title).toBe("Candidate Application");
    expect(result.page.formHeading).toBe("Add Candidate");
    expect(result.fields).toHaveLength(1);

    const field = result.fields[0];
    expect(field).toMatchObject({
      fieldId: "af-1",
      tag: "input",
      type: "text",
      name: "fullName",
      id: "full-name",
      label: "Full name",
      placeholder: "Jane Doe",
      required: true,
      section: "Add Candidate",
      options: null,
    });
    expect(document.getElementById("full-name")?.getAttribute(AF_ID_ATTR)).toBe("af-1");
  });

  it("strips stale data-af-id attributes from hidden fields on rescan", () => {
    document.body.innerHTML = `
      <form>
        <input id="step-1" data-af-id="af-1" type="text" style="display: none" />
        <input id="step-2" type="text" />
      </form>
    `;

    const result = scanPage(document, window);
    expect(document.getElementById("step-1")?.hasAttribute(AF_ID_ATTR)).toBe(false);
    expect(document.getElementById("step-2")?.getAttribute(AF_ID_ATTR)).toBe("af-1");
    expect(result.fields.map((f) => f.id)).toEqual(["step-2"]);
  });

  it("skips zero-size elements when layout is present", () => {
    document.body.innerHTML = `
      <form>
        <input id="visible-input" type="text" />
        <input id="zero-input" type="text" />
      </form>
    `;

    const visible = document.getElementById("visible-input")!;
    vi.spyOn(visible, "getBoundingClientRect").mockReturnValue({
      width: 200,
      height: 32,
      top: 10,
      left: 10,
      right: 210,
      bottom: 42,
      x: 10,
      y: 10,
      toJSON: () => ({}),
    });

    const result = scanPage(document, window);
    expect(result.fields.map((f) => f.id)).toEqual(["visible-input"]);
  });

  it("never reads currentValue from password fields", () => {
    document.body.innerHTML = `
      <form>
        <label for="pw">Password</label>
        <input id="pw" name="password" type="password" value="super-secret" />
      </form>
    `;
    const pw = document.getElementById("pw") as HTMLInputElement;
    pw.value = "super-secret";

    const result = scanPage(document, window);
    expect(result.fields).toHaveLength(1);
    expect(result.fields[0]?.type).toBe("password");
    expect(result.fields[0]?.currentValue).toBe("");
  });

  it("groups radio buttons sharing the same name into a single field", () => {
    document.body.innerHTML = `
      <form>
        <fieldset>
          <legend>Work Authorization</legend>
          <label><input type="radio" name="auth" value="yes" /> Yes</label>
          <label><input type="radio" name="auth" value="no" checked /> No</label>
        </fieldset>
      </form>
    `;

    const result = scanPage(document, window);
    expect(result.fields).toHaveLength(1);
    expect(result.fields[0]).toMatchObject({
      fieldId: "af-1",
      tag: "input",
      type: "radio",
      name: "auth",
      label: "Work Authorization",
      section: "Work Authorization",
      currentValue: "no",
      options: [
        { value: "yes", text: "Yes" },
        { value: "no", text: "No" },
      ],
    });

    const radios = document.querySelectorAll('input[name="auth"]');
    expect(radios[0]?.getAttribute(AF_ID_ATTR)).toBe("af-1");
    expect(radios[1]?.getAttribute(AF_ID_ATTR)).toBe("af-1");
  });

  it("extracts select options, aria-labelledby, sections, file accept, date hints, menu triggers, and contenteditable variants", () => {
    document.body.innerHTML = `
      <nav>
        <button type="button" aria-haspopup="menu">Account</button>
      </nav>
      <form>
        <h2>Personal Info</h2>
        <span id="dob-lbl">Date of birth</span>
        <input id="dob" type="text" aria-labelledby="dob-lbl" placeholder="DD/MM/YYYY" />
        <input id="native-dob" type="date" aria-label="Official DOB" />

        <label>Country
          <select name="country">
            <option value="">Select…</option>
            <option value="IN" selected>India</option>
            <option value="US">United States</option>
          </select>
        </label>

        <h3>Documents</h3>
        <label for="resume">Resume</label>
        <input id="resume" type="file" accept=".pdf,.docx" />

        <button type="button" aria-haspopup="menu" aria-label="Notice period" aria-controls="notice-menu">Select</button>
        <div id="notice-menu" role="menu">
          <div role="menuitemradio" data-value="30d">30 days</div>
          <div role="menuitemradio" data-value="60d">60 days</div>
        </div>

        <label>Bio <div contenteditable="" aria-label="Bio">Hello world</div></label>
        <div contenteditable="plaintext-only" aria-label="Notes">Plain note</div>
      </form>
    `;

    const result = scanPage(document, window);
    expect(result.fields).toHaveLength(7);

    expect(result.fields[0]).toMatchObject({
      label: "Date of birth",
      section: "Personal Info",
      dateFormatHint: "DD/MM/YYYY",
    });
    expect(result.fields[1]).toMatchObject({
      type: "date",
      ariaLabel: "Official DOB",
      dateFormatHint: "YYYY-MM-DD",
    });
    expect(result.fields[2]).toMatchObject({
      type: "select-one",
      label: "Country",
      currentValue: "IN",
      options: [
        { value: "", text: "Select…" },
        { value: "IN", text: "India" },
        { value: "US", text: "United States" },
      ],
    });
    expect(result.fields[3]).toMatchObject({
      type: "file",
      section: "Documents",
      accept: ".pdf,.docx",
    });
    expect(result.fields[4]).toMatchObject({
      type: "custom-dropdown",
      ariaLabel: "Notice period",
      options: [
        { value: "30d", text: "30 days" },
        { value: "60d", text: "60 days" },
      ],
    });
    expect(result.fields[5]).toMatchObject({
      type: "contenteditable",
      label: "Bio",
      ariaLabel: "Bio",
      currentValue: "Hello world",
    });
    expect(result.fields[6]).toMatchObject({
      type: "contenteditable",
      ariaLabel: "Notes",
      currentValue: "Plain note",
    });
  });

  it("truncates strings to 200 chars and caps fields at 150", () => {
    const longText = "x".repeat(260);
    document.title = longText;

    const inputs = Array.from({ length: 165 }, (_, i) => {
      return `<label for="f-${i}">${longText}</label><input id="f-${i}" type="text" placeholder="${longText}" />`;
    }).join("");
    document.body.innerHTML = `<form>${inputs}</form>`;

    const result = scanPage(document, window);
    expect(result.page.title.length).toBe(MAX_TEXT_LENGTH);
    expect(result.fields).toHaveLength(MAX_FIELDS);
    expect(result.fields[0]?.label?.length).toBe(MAX_TEXT_LENGTH);
    expect(result.fields[0]?.placeholder?.length).toBe(MAX_TEXT_LENGTH);
  });
});

describe("scanPage payload limits", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("caps select options at MAX_OPTIONS so the backend does not reject the request", () => {
    const options = Array.from({ length: MAX_OPTIONS + 50 }, (_, i) => `<option value="c${i}">C${i}</option>`);
    document.body.innerHTML = `<form><label for="c">Country</label><select id="c">${options.join("")}</select></form>`;

    const [field] = scanPage(document, window).fields;

    expect(field?.options).toHaveLength(MAX_OPTIONS);
  });

  it("drops the query string and fragment from the page url", () => {
    const fakeWindow = {
      ...window,
      location: { href: "https://hire.example.com/apply?token=secret#step-2" },
      getComputedStyle: window.getComputedStyle.bind(window),
    } as unknown as Window;

    const { page } = scanPage(document, fakeWindow);

    expect(page.url).toBe("https://hire.example.com/apply");
  });
});
