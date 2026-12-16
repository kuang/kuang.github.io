const readingLinks = document.getElementById("reading-links");
const readingStatus = document.getElementById("reading-status");
const retryReads = document.getElementById("retry-reads");

async function loadInternetReads() {
  retryReads.hidden = true;
  readingStatus.textContent = "";
  readingLinks.setAttribute("aria-busy", "true");

  try {
    const response = await fetch(siteApiOrigin + "/api/internet-reads", { cache: "no-store" });
    if (!response.ok) throw new Error("Internet Reads could not be loaded.");

    const reads = await response.json();
    const links = document.createDocumentFragment();
    for (const read of reads) {
      const url = new URL(read.url);
      if (url.protocol !== "https:" && url.protocol !== "http:") continue;

      const link = document.createElement("a");
      link.href = url.href;
      link.textContent = read.title || read.url;
      links.append(link, document.createElement("br"));
    }
    readingStatus.textContent = links.childElementCount ? "" : "No links yet.";
    readingLinks.replaceChildren(links);
  } catch {
    readingStatus.textContent = "The reading list is unavailable right now.";
    retryReads.hidden = false;
  } finally {
    readingLinks.removeAttribute("aria-busy");
  }
}

retryReads.addEventListener("click", loadInternetReads);
loadInternetReads();
