"""Tiny PDF, XLSX and DOCX files built in memory for the document tests."""

import io

import openpyxl
from docx import Document as new_docx

CANDIDATE_TEXT = "Rahul Shah resume"


def make_pdf(text: str = CANDIDATE_TEXT) -> bytes:
    stream = f"BT /F1 12 Tf 20 100 Td ({text}) Tj ET".encode()
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R "
        b"/Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += b"%d 0 obj\n" % number + body + b"\nendobj\n"
    xref_at = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    for offset in offsets:
        out += b"%010d 00000 n \n" % offset
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (
        len(objects) + 1,
        xref_at,
    )
    return bytes(out)


def make_xlsx() -> bytes:
    workbook = openpyxl.Workbook()
    sheet = workbook.active
    assert sheet is not None
    sheet.title = "Vendors"
    sheet.append(["company_name", "tax_id"])
    sheet.append(["Acme Ltd", "GB123"])
    buffer = io.BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def make_docx(extra_paragraph: str = "") -> bytes:
    document = new_docx()
    document.add_paragraph("Invoice INV-1001")
    if extra_paragraph:
        document.add_paragraph(extra_paragraph)
    table = document.add_table(rows=1, cols=2)
    table.rows[0].cells[0].text = "Total"
    table.rows[0].cells[1].text = "1250.50"
    buffer = io.BytesIO()
    document.save(buffer)
    return buffer.getvalue()


def make_csv() -> bytes:
    return b"name,email\nRahul Shah,rahul@example.com\n"
