import { describe, it, expect } from "vitest";
import { parseDocxRevisions } from "../src/extract";

// A fragment of WordprocessingML with the counterparty's tracked changes: the
// liability cap raised from 12 to 24 months (a delete + an insert), and an
// inserted governing-law sentence.
const documentXml = `<?xml version="1.0"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:body>
<w:p><w:r><w:t xml:space="preserve">Liability is capped at </w:t></w:r><w:del w:id="1" w:author="Jane Counsel" w:date="2026-11-20T10:00:00Z"><w:r><w:delText xml:space="preserve">12</w:delText></w:r></w:del><w:ins w:id="2" w:author="Jane Counsel" w:date="2026-11-20T10:00:00Z"><w:r><w:t xml:space="preserve">24</w:t></w:r></w:ins><w:r><w:t xml:space="preserve"> months' fees.</w:t></w:r></w:p>
<w:p><w:ins w:id="3" w:author="Jane Counsel" w:date="2026-11-20T10:01:00Z"><w:r><w:t xml:space="preserve">This Agreement is governed by the laws of England.</w:t></w:r></w:ins></w:p>
</w:body></w:document>`;

const commentsXml = `<?xml version="1.0"?>
<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:comment w:id="1" w:author="Jane Counsel" w:date="2026-11-20T10:02:00Z"><w:p><w:r><w:t>We need a longer cap here.</w:t></w:r></w:p></w:comment>
</w:comments>`;

describe("parseDocxRevisions", () => {
  const r = parseDocxRevisions(documentXml, commentsXml);

  it("flags the document as marked", () => {
    expect(r.hasMarks).toBe(true);
  });

  it("extracts the counterparty's insertions and deletions with authors", () => {
    const ins = r.revisions.filter((x) => x.type === "insert").map((x) => x.text);
    const del = r.revisions.filter((x) => x.type === "delete").map((x) => x.text);
    expect(ins).toContain("24");
    expect(ins).toContain("This Agreement is governed by the laws of England.");
    expect(del).toContain("12");
    expect(r.revisions.every((x) => x.author === "Jane Counsel")).toBe(true);
  });

  it("extracts margin comments", () => {
    expect(r.comments).toHaveLength(1);
    expect(r.comments[0]!.text).toBe("We need a longer cap here.");
    expect(r.comments[0]!.author).toBe("Jane Counsel");
  });

  it("reconstructs the accept-all (clean) view — insertions kept, deletions gone", () => {
    expect(r.clean).toContain("capped at 24 months' fees.");
    expect(r.clean).toContain("governed by the laws of England");
    expect(r.clean).not.toContain("12 months");
  });

  it("reconstructs the reject-all (original) view — deletions kept, insertions gone", () => {
    expect(r.original).toContain("capped at 12 months' fees.");
    expect(r.original).not.toContain("24 months");
    expect(r.original).not.toContain("governed by the laws of England");
  });

  it("returns no marks for a clean document", () => {
    const clean = parseDocxRevisions(`<w:document xmlns:w="x"><w:body><w:p><w:r><w:t>Plain text.</w:t></w:r></w:p></w:body></w:document>`);
    expect(clean.hasMarks).toBe(false);
    expect(clean.revisions).toHaveLength(0);
    expect(clean.clean).toContain("Plain text.");
  });
});
