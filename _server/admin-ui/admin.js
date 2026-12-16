const byId = (id) => document.getElementById(id);
const login = byId("login");
const dashboard = byId("dashboard");
const logout = byId("logout");
const status = byId("status");
let content;
let pending = false;

async function request(path, method = "GET", body) {
  const response = await fetch("/admin" + path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (response.status === 204) return;
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
  return result;
}

function showMessage(message, error = false) {
  status.textContent = message;
  status.toggleAttribute("data-error", error);
}

function showLogin() {
  dashboard.hidden = true;
  logout.hidden = true;
  login.hidden = false;
  byId("password").focus();
}

async function run(action) {
  if (pending) return;
  pending = true;
  dashboard.setAttribute("aria-busy", "true");
  showMessage("");
  try {
    await action();
  } catch (error) {
    if (error.status === 401) showLogin();
    showMessage(error.message, true);
  } finally {
    dashboard.removeAttribute("aria-busy");
    pending = false;
  }
}

async function save(section, value) {
  content[section] = await request("/content/" + section, "PUT", {
    value,
    version: content[section].version,
  });
}

function renderStates() {
  const { states, places } = content.travel.value;
  const visited = new Set(states);
  const withMarkers = new Set(places.map((place) => place.state));

  byId("states").replaceChildren(...content.regions.map((name) => {
    const label = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.value = name;
    box.checked = visited.has(name);
    box.disabled = withMarkers.has(name);
    if (box.disabled) label.title = "A marker in this state marks it as visited";
    label.append(box, name);
    return label;
  }));
}

function setupEditor({
  section, picker, form, add, remove, heading, label, fields, collect, populate, getItems, mergeItems,
  prependNew = false,
}) {
  let selected = -1;
  const itemName = label[0].toUpperCase() + label.slice(1);

  function select(index) {
    const item = getItems()[index];
    selected = item ? index : -1;
    picker.value = String(selected);
    form.reset();
    if (item) populate(item);
    heading.textContent = item ? "Edit " + label : "New " + label;
    remove.hidden = !item;
  }

  function render(index = 0) {
    picker.replaceChildren(new Option("New " + label, "-1"), ...getItems().map(fields));
    select(index);
  }

  picker.addEventListener("change", () => select(Number(picker.value)));
  add.addEventListener("click", () => {
    select(-1);
    form.elements[0].focus();
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    run(async () => {
      const items = [...getItems()];
      const isNew = selected === -1;
      const index = isNew ? (prependNew ? 0 : items.length) : selected;
      items.splice(index, isNew ? 0 : 1, collect(new FormData(form)));
      await save(section, mergeItems(items));
      render(index);
      if (section === "travel") renderStates();
      showMessage(itemName + " saved.");
    });
  });

  remove.addEventListener("click", () => {
    if (selected < 0 || !window.confirm("Remove this " + label + "?")) return;
    run(async () => {
      const items = getItems().filter((item, index) => index !== selected);
      await save(section, mergeItems(items));
      render(Math.min(selected, items.length - 1));
      if (section === "travel") renderStates();
      picker.focus();
      showMessage(itemName + " removed.");
    });
  });

  return render;
}

const renderPlaces = setupEditor({
  section: "travel",
  picker: byId("places"),
  form: byId("place-form"),
  add: byId("add-place"),
  remove: byId("delete-place"),
  heading: byId("place-heading"),
  label: "marker",
  fields: (item, index) => new Option(`${item.name} · ${item.state}`, index),
  getItems: () => content.travel.value.places,
  mergeItems: (places) => ({ ...content.travel.value, places }),
  collect: (values) => ({
    name: values.get("name"),
    state: values.get("state"),
    type: values.get("type"),
    coordinates: [Number(values.get("longitude")), Number(values.get("latitude"))],
  }),
  populate: (item) => {
    byId("place-name").value = item.name;
    byId("place-state").value = item.state;
    byId("place-type").value = item.type;
    [byId("longitude").value, byId("latitude").value] = item.coordinates;
  },
});

const renderVisits = setupEditor({
  section: "international",
  picker: byId("visits"),
  form: byId("visit-form"),
  add: byId("add-visit"),
  remove: byId("delete-visit"),
  heading: byId("visit-heading"),
  label: "visit",
  fields: (item, index) => new Option(`${item.country} · ${item.year}`, index),
  getItems: () => content.international.value,
  mergeItems: (visits) => visits,
  collect: (values) => ({
    country: values.get("country"),
    year: Number(values.get("year")),
    gallery: values.get("gallery"),
  }),
  populate: (item) => {
    byId("visit-country").value = item.country;
    byId("visit-year").value = item.year;
    byId("visit-gallery").value = item.gallery;
  },
});

const renderReads = setupEditor({
  section: "reads",
  picker: byId("links"),
  form: byId("read-form"),
  add: byId("add-read"),
  remove: byId("delete-read"),
  heading: byId("read-heading"),
  label: "link",
  fields: (item, index) => new Option(item.title || item.url, index),
  getItems: () => content.reads.value,
  mergeItems: (reads) => reads,
  collect: (values) => ({ title: values.get("title"), url: values.get("url") }),
  populate: (item) => {
    byId("read-title").value = item.title;
    byId("read-url").value = item.url;
  },
});

const bookForm = byId("book-form");
const renderBooks = setupEditor({
  section: "books",
  picker: byId("books-list"),
  form: bookForm,
  add: byId("add-book"),
  remove: byId("delete-book"),
  heading: byId("book-heading"),
  label: "book",
  fields: (book, index) => new Option(book.title + (book.author ? " · " + book.author : ""), index),
  getItems: () => content.books.value,
  mergeItems: (books) => books,
  collect: (values) => Object.fromEntries(values),
  populate: (book) => {
    for (const [field, value] of Object.entries(book)) bookForm.elements.namedItem(field).value = value;
  },
  prependNew: true,
});

byId("states-form").addEventListener("submit", (event) => {
  event.preventDefault();
  run(async () => {
    const states = [...byId("states").querySelectorAll("input:checked")].map((box) => box.value);
    await save("travel", { ...content.travel.value, states });
    renderStates();
    showMessage("Visited states saved.");
  });
});

for (const button of dashboard.querySelectorAll("nav button")) {
  button.addEventListener("click", () => {
    for (const section of dashboard.querySelectorAll("section")) {
      section.hidden = section.id !== button.dataset.section;
    }
    for (const tab of dashboard.querySelectorAll("nav button")) {
      tab.setAttribute("aria-pressed", tab === button ? "true" : "false");
    }
  });
}

async function openDashboard() {
  content = await request("/content");
  byId("place-state").replaceChildren(
    new Option("Choose a state or district", ""), ...content.regions.map((name) => new Option(name, name))
  );
  byId("visit-gallery").replaceChildren(
    new Option("No gallery", ""),
    ...content.internationalGalleries.map(({ label, id }) => new Option(label, id))
  );
  renderPlaces();
  renderStates();
  renderVisits();
  renderReads();
  renderBooks();
  login.hidden = true;
  logout.hidden = false;
  dashboard.hidden = false;
}

login.addEventListener("submit", (event) => {
  event.preventDefault();
  run(async () => {
    await request("/login", "POST", { password: byId("password").value });
    login.reset();
    await openDashboard();
    dashboard.querySelector('button[aria-pressed="true"]').focus();
  });
});

logout.addEventListener("click", () => run(async () => {
  await request("/logout", "POST");
  content = undefined;
  showLogin();
  showMessage("Signed out.");
}));

openDashboard().catch((error) => {
  if (error.status === 401) showLogin();
  else showMessage(error.message, true);
});
