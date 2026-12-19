import { encode } from '../vendor/qr/encode.js';
import { toSvg } from '../vendor/qr/svg.js';

const $ = (selector) => document.querySelector(selector);
const toggle = $('#toggle');
const search = $('#search');
const category = $('#category');
const modal = $('#qr-demo');
const more = $('#more');
const listing = $('#catalogue');
const cards = Array.from(document.querySelectorAll('[data-project]'));
const links = Array.from(document.querySelectorAll('#filters a'));
const pageSize = 12;
let limit = pageSize;

const normal = (value) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const index = Array.from(listing.children, (row) => {
  const { name, subject, tags } = row.dataset;
  const associated = cards.filter((card) => card.dataset.project === name);
  const terms = associated.map((card) => card.dataset.terms + ' ' + card.textContent);
  for (const card of associated) {
    const action = card.querySelector('.action a');
    if (!action || action.href === row.querySelector('a').href) continue;
    const link = action.cloneNode(true);
    link.classList.add('plain');
    row.querySelector('p').parentElement.append(link);
  }
  return {
    row,
    name: normal(name),
    subject,
    curated: associated.length > 0,
    words: normal([name, subject, tags, row.textContent, ...terms].join(' ')),
  };
});

function select(group) {
  for (const link of links) {
    if (link.hash === '#' + group) link.setAttribute('aria-current', 'true');
    else link.removeAttribute('aria-current');
  }
  $('.drawer').hidden = listing.hidden = group !== 'all';
  $('#results').hidden = group === 'all';
  $('#empty').hidden = more.hidden = true;
  if (group === 'all') return filter();
  let count = 0;
  for (const card of cards) {
    card.hidden = !card.dataset.groups.split(' ').includes(group);
    if (!card.hidden) count++;
  }
  $('#status').textContent = count + ' selected projects';
}

function filter(showMore = false) {
  const key = normal(search.value);
  const terms = key.split(' ');
  const score = ({ name, curated }) =>
    (name === key ? 10 : 0) + (name.startsWith(key) ? 4 : 0) + Number(curated);
  const results = index.filter(
    ({ subject, words }) =>
      (!category.value || category.value === subject) && terms.every((term) => words.includes(term)),
  );
  results.sort((a, b) => (key ? score(b) - score(a) : 0) || a.name.localeCompare(b.name, 'en'));
  const matches = results.length + (results.length === 1 ? ' project' : ' projects');
  $('#found').textContent = matches;
  $('#status').textContent = matches + ' found';
  $('#empty').hidden = results.length !== 0;
  limit = showMore ? limit + pageSize : pageSize;
  listing.replaceChildren(...results.slice(0, limit).map((item) => item.row));
  more.hidden = limit >= results.length;
  if (!more.hidden) more.textContent = 'Show ' + Math.min(pageSize, results.length - limit) + ' more';
  if (showMore) listing.children[limit - pageSize]?.querySelector('a')?.focus();
}

function choose(group) {
  search.value = category.value = '';
  select(group);
}

function route() {
  const hash = location.hash;
  // Existing listening links can include a quality, position and start time.
  const quality = new URLSearchParams(location.search).get('q');
  if (
    ['full', 'preview'].includes(quality) ||
    /^#(showcase-experience|demo|how-it-works|stack|spry|performance|build|public-play|lab-video)$/.test(hash)
  ) {
    location.replace('/live-media.html' + location.search + (hash === '#demo' ? '#showcase-experience' : hash));
  } else if (/^#(why|ecosystem|payments|stack-[a-z0-9-]+)$/.test(hash)) {
    location.replace('/guide.html' + hash);
  } else if (links.some((link) => link.hash === hash)) {
    choose(hash.slice(1));
    $('#projects').scrollIntoView();
  }
}

for (const link of links)
  link.addEventListener('click', (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    choose(link.hash.slice(1));
    history.replaceState(null, '', link.hash);
  });
$('#reset').onclick = () => {
  choose('all');
  search.focus();
};
more.onclick = () => filter(true);
search.oninput = () => select(search.value || category.value ? 'all' : 'featured');
category.onchange = () => filter();
toggle.onclick = () =>
  toggle.setAttribute('aria-expanded', String(toggle.getAttribute('aria-expanded') === 'false'));
document.addEventListener('click', (event) => {
  if (!event.target.closest('#toggle')) toggle.setAttribute('aria-expanded', 'false');
});
document.addEventListener('keydown', (event) => {
  if (document.querySelector('dialog[open]')) return;
  if (
    event.key === '/' &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.metaKey &&
    !event.target.closest('input,select,textarea')
  ) {
    event.preventDefault();
    toggle.setAttribute('aria-expanded', 'false');
    search.focus();
  }
  if (event.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') {
    toggle.setAttribute('aria-expanded', 'false');
    toggle.focus();
  }
});

// The practice words are a fixed teaching example. No call or account is created.
const practice = $('#practice');
document.addEventListener('click', (event) => {
  if (
    event.target.closest('[data-practice]') &&
    practice.showModal &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  ) {
    event.preventDefault();
    practice.showModal();
  }
});
for (const button of practice.querySelectorAll('[data-match]')) {
  button.onclick = () => {
    const lead = button.dataset.match === 'no' ? 'Correct.' : 'Look at the second word.';
    $('#answer').textContent =
      lead +
      ' “River” and “garden” differ. Hang up and call your friend on a number you already trust. Even a match alone cannot prove who is speaking.';
  };
}
practice.onclose = () => {
  $('#answer').textContent = '';
};

const payload = $('#payload');
const output = $('#output');
const save = $('#save');
function updateCode() {
  const value = payload.value;
  save.hidden = !value;
  if (!value) {
    output.textContent = 'Enter some text above.';
    save.removeAttribute('href');
    return;
  }
  const image = new Image();
  image.alt = 'QR code for the text above';
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(toSvg(encode(value)));
  output.replaceChildren(image);
  save.href = image.src;
}
$('[data-qr]').addEventListener('click', (event) => {
  if (!modal.showModal || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  modal.showModal();
  updateCode();
  payload.select();
});
payload.oninput = updateCode;
modal.addEventListener('close', () => {
  payload.value = payload.defaultValue;
  output.replaceChildren();
  save.removeAttribute('href');
});

window.addEventListener('hashchange', route);
route();
if (search.value) select('all');
