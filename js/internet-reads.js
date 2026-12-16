async function loadInternetReads() {
  const response = await fetch(siteApiOrigin + "/api/internet-reads");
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
  document.getElementById("reading-links").replaceChildren(links);
}

loadInternetReads().catch((error) => {
  console.warn("Showing the original reading list.", error);
});
