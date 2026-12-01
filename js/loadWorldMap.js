const worldWidth = 960;
const worldHeight = 500;

// Key = country name as it appears in the GeoJSON below.
// Value = year first visited.
const countryVisits = {
  "China": 1998,
  "United States of America": 2000,
  "Mexico": 2022,
  "Switzerland": 2022,
  "Germany": 2022,
  "Norway": 2022,
  "United Kingdom": 2022,
  "Fiji": 2022,
  "Australia": 2022,
  "New Zealand": 2022,
  "Chile": 2022,
  "Japan": 2023,
  "Taiwan": 2023,
  "Canada": 2024,
  "Italy": 2024,
  "Vatican": 2024,
  "Hungary": 2024,
  "Slovakia": 2024,
  "Austria": 2024,
  "Spain": 2024,
  "France": 2024,
  "Qatar": 2024,
  "Nepal": 2024,
  "Singapore": 2024,
  "Turkey": 2025,
  "Jordan": 2025,
  "Guatemala": 2025,
  "Peru": 2025,
  "Vietnam": 2025,
  "Thailand": 2025,
  "Netherlands": 2026,
  "Belgium": 2026,
  "Uzbekistan": 2026,
  "Tajikistan": 2026,
};

const worldMapURL =
  "https://raw.githubusercontent.com/johan/world.geo.json/master/countries.geo.json";

function positionTooltipAt(pageX, pageY) {
  const tooltipEl = document.getElementById("tooltip");
  if (!tooltipEl) return;
  const margin = 12;
  const w = tooltipEl.offsetWidth;
  const h = tooltipEl.offsetHeight;
  const vpRight = window.scrollX + window.innerWidth;
  const vpBottom = window.scrollY + window.innerHeight;

  let left = pageX + margin;
  let top = pageY + margin;
  if (left + w > vpRight - margin) left = pageX - w - margin;
  if (top + h > vpBottom - margin) top = pageY - h - margin;
  if (left < window.scrollX + margin) left = window.scrollX + margin;
  if (top < window.scrollY + margin) top = window.scrollY + margin;

  d3.select("#tooltip").style("left", left + "px").style("top", top + "px");
}

async function loadWorldMap() {
  const mapData = await d3.json(worldMapURL);

  const projection = d3
    .geoNaturalEarth1()
    .scale(170)
    .translate([worldWidth / 2, worldHeight / 2]);

  const worldPath = d3.geoPath().projection(projection);

  if (d3.select("#tooltip").empty()) {
    d3.select("body").append("div").attr("id", "tooltip");
  }

  const svg = d3
    .select("div#world-map")
    .append("svg")
    .attr("viewBox", `0 0 ${worldWidth} ${worldHeight}`)
    .attr("preserveAspectRatio", "xMidYMid meet")
    .style("width", "100%")
    .style("height", "auto");

  svg
    .append("g")
    .attr("class", "countries")
    .selectAll("path")
    .data(mapData.features)
    .enter()
    .append("path")
    .attr("d", worldPath)
    .classed("been-to", function (d) {
      return countryVisits[d.properties.name] !== undefined;
    })
    .on("mouseover", function (d) {
      const year = countryVisits[d.properties.name];
      if (year === undefined) return;
      d3.select("#tooltip")
        .style("opacity", 1)
        .text(`${d.properties.name} (${year})`);
    })
    .on("mousemove", function (d) {
      if (countryVisits[d.properties.name] === undefined) return;
      positionTooltipAt(d3.event.pageX, d3.event.pageY);
    })
    .on("mouseout", function () {
      d3.select("#tooltip").style("opacity", 0);
    })
    .on("touchstart", function (d) {
      const year = countryVisits[d.properties.name];
      if (year === undefined) return;
      const touch = d3.event.touches[0];
      d3.select("#tooltip")
        .style("opacity", 1)
        .text(`${d.properties.name} (${year})`);
      positionTooltipAt(touch.pageX, touch.pageY);
      d3.event.stopPropagation();
    });

  document.addEventListener("touchstart", function (e) {
    if (!e.target.closest("#world-map, #map")) {
      d3.select("#tooltip").style("opacity", 0);
    }
  });

  document.getElementById("countries-count").innerHTML =
    "Countries visited: " + Object.keys(countryVisits).length;
}

loadWorldMap();
