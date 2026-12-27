// The labs played by this folder's script: what each is called, and where its scenes are.
const LABS = {
  items: { dir: "items-lab", file: "ItemsLab", title: "Items Lab", about: "every item" },
  abilities: { dir: "abilities-lab", file: "AbilitiesLab", title: "Abilities Lab", about: "every ability" },
  levels: { dir: "creep-level-lab", file: "CreepLevelLab", title: "Creep Level Lab", about: "spells aimed at strong creeps" },
};

export function labOf(name) {
  if (LABS[name]) return LABS[name];
  console.error(`which lab? ${Object.keys(LABS).join(" or ")}`);
  process.exit(2);
}
