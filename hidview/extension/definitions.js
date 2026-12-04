async function load(name) {
  const response = await fetch(chrome.runtime.getURL(name));
  if (!response.ok) throw new Error(name);
  return response.json();
}
export const definitions = Promise.all(
  ["via-rules.json","profiles.json","kb-profiles.json","via-devices.json"].map(load)
).then(([rules,manual,generated,via]) => [rules,[...manual,...generated],new Set(via)]);
