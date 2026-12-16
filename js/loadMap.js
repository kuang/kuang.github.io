//Width and height of map
const width = 896;
const height = 464;

const projection = d3.geoAlbersUsa();

// Define path generator
const path = d3
  .geoPath() // path generator that will convert GeoJSON to SVG paths
  .projection(projection); // tell path generator to use albersUsa projection

const googleSheetsLink =
  "https://sheets.googleapis.com/v4/spreadsheets/1rp9DbKZ6S1XxXAisAy-MPLqzeLyECViiXDl00WouV2g/values/Sheet1?key=AIzaSyDHFE1H6dDiIKz6tILi0lGE3FeKdH0ZapA";

const usMap =
  "https://raw.githubusercontent.com/PublicaMundi/MappingAPI/master/data/geojson/us-states.json";
let statesVisited = [];
let placesVisitedLocations = [];
let placesVisitedArray = [];

let locMap = {};
let googleMapsAPILink =
  "https://maps.googleapis.com/maps/api/geocode/json?address=";

// please don't steal my API key- too lazy to hide it
let apiKey = "&key=AIzaSyDHFE1H6dDiIKz6tILi0lGE3FeKdH0ZapA";

async function placesToCoords(placesList) {
  let places_not_cached = [];
  for (const place of placesList) {
    if (localStorage.getItem(place.name) !== null) {
      const coord = JSON.parse(localStorage.getItem(place.name));

      placesVisitedLocations.push(coord);
      locMap[coord[0] + coord[1]] = place.name;
    } else {
      places_not_cached.push(place);
    }
  }
  console.log(`number cached: ${placesList.length - places_not_cached.length}`);

  const promises = places_not_cached.map(individualPlaceToCoords);
  await Promise.all(promises)
    .then(function (data) {
      for (const [i, place] of data.entries()) {
        if (place.status == "OK") {
          const latLongObj = place.results[0].geometry.location;
          const loc = [latLongObj.lng, latLongObj.lat];
          placesVisitedLocations.push(loc);
          locMap[latLongObj.lng + latLongObj.lat] = places_not_cached[i].name;

          localStorage.setItem(places_not_cached[i].name, JSON.stringify(loc));
        } else {
          console.log(
            `no data found for ${JSON.stringify(places_not_cached[i].name)}`
          );
        }
      }
    })
    .catch(function (error) {
      console.log(error);
    });
}

function individualPlaceToCoords(place) {
  const gmapsAPISearchString = googleMapsAPILink + place.name + apiKey;
  return d3.json(gmapsAPISearchString);
}

function getNameFromCoords(coords) {
  const hash = coords[0] + coords[1];
  return locMap[hash];
}

function getColorFromCoords(coords) {
  const name = getNameFromCoords(coords);
  const matchingPlace = placesVisitedArray.find((place) => place.name == name);
  if (matchingPlace.type == "school") {
    return "blue";
  }
  return "green";
}

async function loadMap() {
  let mapData = await d3.json(usMap);
  projection.fitExtent([[12, 12], [width - 12, height - 12]], mapData);

  // ["State", "Schools Visited", "National Parks Visited"]
  let statesData = await d3.json(googleSheetsLink);

  // remove first from array
  statesData.values.shift();

  // parse spreadsheet data to create array of all places
  statesData.values.forEach((state) => {
    statesVisited.push(state[0]);
    const schoolsvisitedString = state[1] || "";
    const npsvisitedString = state[2] || "";

    const schoolsVisitedInCurrState =
      schoolsvisitedString.length > 0 ? schoolsvisitedString.split(", ") : [];
    const npsVisitedInCurrState =
      npsvisitedString.length > 0 ? npsvisitedString.split(", ") : [];

    schoolsVisitedInCurrState.forEach((school) => {
      placesVisitedArray.push({ name: school, type: "school" });
    });
    npsVisitedInCurrState.forEach((nps) => {
      placesVisitedArray.push({ name: nps, type: "national park" });
    });
  });

  const tooltip = d3.select("body").append("div")
    .attr("id", "tooltip")
    .attr("aria-hidden", "true");

  function showMarker(d) {
    tooltip.text(getNameFromCoords(d));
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
      return statesVisited.includes(d.properties.name);
    });

  await placesToCoords(placesVisitedArray);

  svg
    .selectAll("circle")
    .data(placesVisitedLocations.filter((coords) => projection(coords)))
    .enter()
    .append("circle")
    .attr("class", "map-marker")
    .attr("tabindex", 0)
    .attr("aria-label", getNameFromCoords)
    .attr("cx", function (d) {
      return projection(d)[0];
    })
    .attr("cy", function (d) {
      return projection(d)[1];
    })
    .attr("r", "4.5px")
    .attr("fill", function (d) {
      return getColorFromCoords(d);
    })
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

  const numschools = placesVisitedArray.filter(
    (place) => place.type == "school"
  ).length;
  const infoText =
    "States visited: " +
    statesVisited.length +
    "</br> Colleges visited: " +
    numschools +
    "</br> National Parks visited: " +
    (placesVisitedArray.length - numschools);
  document.getElementById("numbers").innerHTML = infoText;
}

loadMap();
