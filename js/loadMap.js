//Width and height of map
const width = 896;
const height = 464;

const projection = d3.geoAlbersUsa();

// Define path generator
const path = d3
  .geoPath() // path generator that will convert GeoJSON to SVG paths
  .projection(projection); // tell path generator to use albersUsa projection

const mapGeometryUrl =
  "https://raw.githubusercontent.com/PublicaMundi/MappingAPI/master/data/geojson/us-states.json";
const travelStatus = document.getElementById("numbers");

async function loadMap() {
  const [mapData, { states, places }] = await Promise.all([
    d3.json(mapGeometryUrl),
    d3.json(siteApiOrigin + "/api/travel/domestic"),
  ]);
  const statesVisited = new Set(states);
  projection.fitExtent([[12, 12], [width - 12, height - 12]], mapData);

  const tooltip = d3.select("body").append("div")
    .attr("id", "tooltip")
    .attr("aria-hidden", "true");

  function showMarker(d) {
    tooltip.text(d.name);
    const marker = this.getBoundingClientRect();
    const box = tooltip.node().getBoundingClientRect();
    const left = Math.min(marker.left, document.documentElement.clientWidth - box.width - 8);
    const top = marker.bottom + box.height + 8 <= window.innerHeight
      ? marker.bottom + 8
      : marker.top - box.height - 8;
    tooltip.style("left", Math.max(8, left) + "px")
      .style("top", Math.max(8, top) + "px")
      .style("opacity", 1);
  }

  function hideMarker() {
    tooltip.style("opacity", 0);
  }

  let svg = d3
    .select("div#map")
    .append("svg")
    .attr("width", width)
    .attr("height", height)
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("aria-label", "Map of domestic travel");

  svg
    .append("g")
    .attr("class", "states")
    .selectAll("path")
    .data(mapData.features)
    .enter()
    .append("path")
    .attr("d", path)
    .classed("been-to", function (d) {
      return statesVisited.has(d.properties.name);
    });

  const markers = places.map((place) => ({
    ...place,
    point: projection(place.coordinates),
  })).filter((place) => place.point);

  svg
    .selectAll("circle")
    .data(markers)
    .enter()
    .append("circle")
    .attr("class", "map-marker")
    .attr("tabindex", 0)
    .attr("aria-label", (d) => d.name)
    .attr("cx", (d) => d.point[0])
    .attr("cy", (d) => d.point[1])
    .attr("r", "4.5px")
    .attr("fill", (d) => d.type === "school" ? "blue" : "green")
    .on("mouseenter focus click", showMarker)
    .on("mouseleave blur", hideMarker);

  document.addEventListener("click", (event) => {
    if (!event.target.closest(".map-marker")) hideMarker();
  });
  window.addEventListener("scroll", hideMarker, { passive: true });
  window.addEventListener("resize", hideMarker);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") hideMarker();
  });

  const colleges = places.filter((place) => place.type === "school").length;
  const parks = places.filter((place) => place.type === "national park").length;
  travelStatus.replaceChildren(
    `States visited: ${statesVisited.size}`,
    document.createElement("br"),
    `Colleges visited: ${colleges}`,
    document.createElement("br"),
    `National Parks visited: ${parks}`
  );
}

loadMap().catch((error) => {
  console.error("Could not load the domestic travel map.", error);
  travelStatus.textContent = "The domestic travel map is unavailable right now.";
});
