const bookRows = document.getElementById("book-rows");
const booksStatus = document.getElementById("books-status");
const retryBooks = document.getElementById("retry-books");

function appendBookNotes(cell, notes) {
  const tokens = notes.matchAll(/>>>|\b(?:(?:https?|ftp):\/\/|www\.)[^\s<>"']+/gi);
  let offset = 0;
  for (const match of tokens) {
    cell.append(notes.slice(offset, match.index));
    const token = match[0];
    offset = match.index + token.length;
    if (token === ">>>") {
      cell.append(document.createElement("br"), document.createElement("br"));
      continue;
    }

    const text = token.replace(/[.,!?;:]+$/, "");
    const href = /^www\./i.test(text) ? "https://" + text : text;
    if (!URL.canParse(href)) {
      cell.append(token);
      continue;
    }

    const link = document.createElement("a");
    link.href = href;
    link.textContent = text;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    cell.append(link, token.slice(text.length));
  }
  cell.append(notes.slice(offset));
}

async function loadBooks() {
  retryBooks.hidden = true;
  booksStatus.textContent = "";
  bookRows.setAttribute("aria-busy", "true");

  try {
    const response = await fetch(siteApiOrigin + "/api/books", { cache: "no-store" });
    if (!response.ok) throw new Error("The book list could not be loaded.");

    const books = await response.json();
    const rows = document.createDocumentFragment();
    for (const book of books) {
      const row = document.createElement("tr");
      for (const [field, className] of [
        ["title", "title"], ["author", "author"], ["yearRead", "year_read"],
        ["notes", "notes"], ["tags", "tags"],
      ]) {
        const cell = row.insertCell();
        cell.className = className;
        if (field === "notes") appendBookNotes(cell, book.notes);
        else cell.textContent = book[field];
      }
      rows.append(row);
    }
    bookRows.replaceChildren(rows);
    booksStatus.textContent = books.length ? "" : "No books yet.";
  } catch {
    booksStatus.textContent = "The book list is unavailable right now.";
    retryBooks.hidden = false;
  } finally {
    bookRows.removeAttribute("aria-busy");
  }
}

retryBooks.addEventListener("click", loadBooks);
loadBooks();
