const COUNTRY_URL_PARAM = "country";
const DEFAULT_COUNTRY = "uzbekistan";
const VISITS_CACHE_KEY = "international-travel-v1";
const mobileLayout = window.matchMedia("(max-width: 700px)");
const countryHistory = document.getElementById("left-international");
const countryList = document.getElementById("country-list");
const countrySelect = document.getElementById("country-select");
const countryName = document.getElementById("country-name");
const gallery = document.getElementById("gallery");
const photoCount = document.getElementById("photo-count");
const viewer = document.getElementById("photo-viewer");
const viewerStatus = document.getElementById("viewer-status");
const viewerStage = document.getElementById("viewer-stage");
const viewerImage = document.getElementById("viewer-image");
const viewerError = document.getElementById("viewer-error");
const countryLinks = new Map();
const galleryPhotos = new Map(Object.entries(allCountryFiles)
  .filter(([, photos]) => photos.length)
  .map(([name, photos]) => [name.replaceAll(" ", "_"), photos]));
let preferredCountry = new URLSearchParams(window.location.search).get(COUNTRY_URL_PARAM);
let displayedVisits = JSON.stringify(currentVisitMarkup());
let selectedPhotos = [];
let viewerIndex = 0;
let openerIndex = 0;
let swipeStart;

function updateCountryPicker() {
  countryLinks.clear();
  const options = document.createDocumentFragment();
  for (const yearList of countryList.querySelectorAll("ol")) {
    const group = document.createElement("optgroup");
    group.label = yearList.previousElementSibling.textContent;
    for (const link of yearList.querySelectorAll(".country")) {
      const id = link.dataset.gallery;
      if (countryLinks.has(id)) continue;
      countryLinks.set(id, link);
      group.append(new Option(link.textContent, id));
    }
    if (group.childElementCount) options.append(group);
  }
  countrySelect.replaceChildren(options);
  countrySelect.hidden = countryLinks.size === 0;
  countrySelect.labels[0].hidden = countrySelect.hidden;
  selectCountry([preferredCountry, DEFAULT_COUNTRY].find((id) => countryLinks.has(id))
    || countryLinks.keys().next().value);
}

function renderVisits(visits) {
  const byYear = new Map();
  for (const visit of visits) {
    if (!byYear.has(visit.year)) byYear.set(visit.year, []);
    byYear.get(visit.year).push(visit);
  }

  const list = document.createDocumentFragment();
  const galleryAnchors = new Set();
  let start = 1;
  for (const [year, yearVisits] of [...byYear].sort(([a], [b]) => a - b)) {
    const heading = document.createElement("h2");
    heading.textContent = year;
    const yearList = document.createElement("ol");
    yearList.start = start;
    start += yearVisits.length;
    for (const { country, gallery: id } of yearVisits) {
      const item = document.createElement("li");
      if (galleryPhotos.has(id)) {
        const link = document.createElement("a");
        link.href = "?" + new URLSearchParams({ [COUNTRY_URL_PARAM]: id });
        link.className = "country";
        link.dataset.gallery = id;
        link.textContent = country;
        if (!galleryAnchors.has(id)) {
          link.id = id;
          galleryAnchors.add(id);
        }
        item.append(link);
      } else {
        item.textContent = country;
      }
      yearList.append(item);
    }
    list.append(heading, yearList);
  }
  if (!visits.length) {
    const empty = document.createElement("p");
    empty.textContent = "No international visits yet.";
    list.append(empty);
  }
  countryList.replaceChildren(list);
  displayedVisits = JSON.stringify(visits);
}

function validVisits(visits) {
  return Array.isArray(visits) && visits.every((visit) => Number.isInteger(visit?.year)
    && typeof visit.country === "string" && typeof visit.gallery === "string");
}

function currentVisitMarkup() {
  return [...countryList.querySelectorAll("ol")].flatMap((yearList) => {
    const year = Number(yearList.previousElementSibling.textContent);
    return [...yearList.children].map((item) => ({
      year,
      country: item.textContent,
      gallery: item.querySelector(".country")?.dataset.gallery || "",
    }));
  });
}

async function refreshVisits() {
  const response = await fetch(siteApiOrigin + "/api/travel/international", { cache: "no-store" });
  if (!response.ok) return;
  const visits = await response.json();
  if (!validVisits(visits)) return;

  const snapshot = JSON.stringify(visits);
  try {
    localStorage.setItem(VISITS_CACHE_KEY, snapshot);
  } catch {
    // The built-in sidebar still works when storage is unavailable.
  }
  if (snapshot === displayedVisits) return;

  const applyVisits = () => {
    const focusedGallery = document.activeElement?.dataset.gallery;
    renderVisits(visits);
    updateCountryPicker();
    if (focusedGallery) {
      (countryLinks.get(focusedGallery) || countryList.querySelector(".country"))
        ?.focus({ preventScroll: true });
    }
  };
  if (viewer.open) viewer.addEventListener("close", applyVisits, { once: true });
  else applyVisits();
}

function showPhoto(index) {
  viewerIndex = (index + selectedPhotos.length) % selectedPhotos.length;
  const label = `${countryName.textContent} · ${viewerIndex + 1} of ${selectedPhotos.length}`;
  viewerStatus.textContent = label;
  viewerImage.alt = label;
  viewerError.hidden = true;
  viewerImage.src = googlePhotoSize(selectedPhotos[viewerIndex], 16383);
}

function googlePhotoSize(filePath, size) {
  return filePath.replace(/=w\d+-h\d+$/, "") + `=w${size}-h${size}`;
}

document.getElementById("viewer-close").addEventListener("click", () => viewer.close());
document.getElementById("viewer-previous").addEventListener("click", () => showPhoto(viewerIndex - 1));
document.getElementById("viewer-next").addEventListener("click", () => showPhoto(viewerIndex + 1));
viewerImage.addEventListener("error", () => {
  const fallback = selectedPhotos[viewerIndex];
  if (viewerImage.src !== fallback) {
    viewerImage.src = fallback;
  } else {
    viewerError.hidden = false;
  }
});
viewer.addEventListener("close", () => {
  swipeStart = undefined;
  viewerImage.removeAttribute("src");
  gallery.children[openerIndex]?.focus({ preventScroll: true });
});
viewer.addEventListener("keydown", (event) => {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  event.preventDefault();
  showPhoto(viewerIndex + (event.key === "ArrowLeft" ? -1 : 1));
});
viewerStage.addEventListener("touchstart", (event) => {
  swipeStart = event.touches.length === 1 ? event.touches[0] : undefined;
}, { passive: true });
viewerStage.addEventListener("touchcancel", () => { swipeStart = undefined; });
viewerStage.addEventListener("touchend", (event) => {
  if (!swipeStart) return;
  const dx = event.changedTouches[0].clientX - swipeStart.clientX;
  const dy = event.changedTouches[0].clientY - swipeStart.clientY;
  swipeStart = undefined;
  if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.5) {
    showPhoto(viewerIndex + (dx < 0 ? 1 : -1));
  }
}, { passive: true });

function renderGallery() {
  const tiledGallery = window.jQuery?.(gallery);
  tiledGallery?.justifiedGallery?.("destroy");
  const photos = document.createDocumentFragment();
  const isMobile = mobileLayout.matches;

  for (const [index, filePath] of selectedPhotos.entries()) {
    const photo = document.createElement("a");
    photo.className = "gallery-photo";
    photo.href = filePath;
    photo.setAttribute("aria-haspopup", "dialog");
    photo.setAttribute("aria-label", `View photo ${index + 1} of ${selectedPhotos.length}`);
    photo.addEventListener("click", (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      openerIndex = index;
      showPhoto(index);
      viewer.showModal();
    });
    const img = document.createElement("img");
    img.alt = "";
    img.addEventListener("error", () => {
      if (img.src !== filePath) {
        img.src = filePath;
      } else {
        photo.classList.add("photo-unavailable");
      }
    });
    img.src = isMobile ? googlePhotoSize(filePath, 640) : filePath;
    photo.append(img);
    photos.append(photo);
  }

  gallery.replaceChildren(photos);
  layoutGallery();
}

function layoutGallery() {
  if (!selectedPhotos.length) return;
  window.jQuery?.(gallery).justifiedGallery?.({
    rowHeight: mobileLayout.matches ? 125 : 250,
    lastRow: "nojustify",
    margins: 5,
    captions: false,
  });
}

function selectCountry(country, updateURL = false) {
  const link = countryLinks.get(country);
  for (const entry of countryList.querySelectorAll(".country")) {
    if (entry.dataset.gallery === country) entry.setAttribute("aria-current", "true");
    else entry.removeAttribute("aria-current");
  }
  countryName.textContent = link?.textContent || "";
  const photos = galleryPhotos.get(country) || [];
  photoCount.textContent = photos.length ? `${photos.length} photos` : "";
  countrySelect.value = country || "";
  if (selectedPhotos !== photos) {
    selectedPhotos = photos;
    renderGallery();
  }

  if (updateURL) {
    preferredCountry = country;
    const url = new URL(window.location);
    url.searchParams.set(COUNTRY_URL_PARAM, country);
    window.history.replaceState({}, "", url);
  }
}

countryList.addEventListener("click", (event) => {
  const link = event.target.closest("a.country");
  if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  selectCountry(link.dataset.gallery, true);
  if (mobileLayout.matches) {
    countryHistory.open = false;
    countrySelect.focus();
  }
});
countrySelect.addEventListener("change", () => selectCountry(countrySelect.value, true));
document.getElementById("gallery-layout").addEventListener("load", layoutGallery);
mobileLayout.addEventListener("change", () => {
  countryHistory.open = !mobileLayout.matches;
  renderGallery();
});

countryHistory.open = !mobileLayout.matches;
try {
  const snapshot = JSON.parse(localStorage.getItem(VISITS_CACHE_KEY));
  if (validVisits(snapshot) && JSON.stringify(snapshot) !== displayedVisits) {
    renderVisits(snapshot);
  }
} catch {
  // Fall back to the visits already present in the HTML.
}
updateCountryPicker();
refreshVisits().catch((error) => console.warn("Using the saved travel list.", error));
