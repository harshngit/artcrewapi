// Creates a partner's catalogue from a JSON file (e.g. a printed price list typed in):
//   main packages → their sub packages → add-ons (for the main package)
// using the same validation and rules as the /partners/me/package-groups, /packages and /addons endpoints.
// Anything the partner already has with the same name is skipped, so it is safe to run again.
//
//   node scripts/import-packages.js --email owner@example.com --file catalogue.json           dry run: validates, prints the plan
//   node scripts/import-packages.js --email owner@example.com --file catalogue.json --apply   create everything
//   (--phone 98XXXXXXXX instead of --email works too)
//
// File: [{ ...main package fields, packages: [sub package bodies], addons: [add-on bodies] }]
// See scripts/data/example-catalogue.json for the format (made-up example content).
const path = require('path');
const { validationResult } = require('express-validator');

const pool = require('../src/config/db');
const { normalizePhone, normalizeEmail } = require('../src/utils/identifier');
const UserModel = require('../src/models/user.model');
const PartnerModel = require('../src/models/partner.model');
const CatalogueModel = require('../src/models/catalogue.model');
const MasterModel = require('../src/models/master.model');
const CatalogueService = require('../src/services/catalogue.service');
const rules = require('../src/validations/partner.validation');

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
};
const APPLY = process.argv.includes('--apply');
const FILE = arg('file') && path.resolve(arg('file'));
const key = (name) => name.trim().toLowerCase();

// Runs the API's validation rules on one body; returns the sanitised body or throws with the messages.
const validate = async (chain, body, what) => {
  const req = { body: JSON.parse(JSON.stringify(body)) };
  for (const rule of chain) await rule.run(req);
  const errors = validationResult(req).array();
  if (errors.length) throw new Error(`${what}: ${errors.map((e) => `${e.path}: ${e.msg}`).join('; ')}`);
  if (req.body.category && !(await MasterModel.findCategory(req.body.category))) {
    throw new Error(`${what}: unknown category ${req.body.category}`);
  }
  return req.body;
};

const main = async () => {
  const email = arg('email');
  const phone = arg('phone');
  if (!email && !phone) throw new Error('Pass --email or --phone of the partner owner account');
  if (!FILE) throw new Error('Pass --file <catalogue.json> (format: scripts/data/example-catalogue.json)');
  const user = email ? await UserModel.findBy('email', normalizeEmail(email)) : await UserModel.findBy('phone', normalizePhone(phone));
  if (!user) throw new Error('No account with that email / phone');
  const partner = await PartnerModel.findByUserId(user.id);
  if (!partner) throw new Error(`${user.email || user.phone} has no partner profile (role ${user.role})`);
  if (partner.type === 'studio') {
    throw new Error('This partner is a studio: studios are booked by the hour and cannot have packages. Use a freelancer account.');
  }

  const groups = require(FILE);
  const [haveGroups, havePackages, haveAddons] = await Promise.all([
    CatalogueModel.listGroups([partner.id]),
    CatalogueModel.listPackages([partner.id]),
    CatalogueModel.listAddons([partner.id]),
  ]);
  const groupIds = new Map(haveGroups.map((g) => [key(g.name), g.id]));
  const packageNames = new Set(havePackages.map((k) => key(k.name)));
  const addonNames = new Set(haveAddons.map((a) => `${a.group_id}:${key(a.name)}`));
  console.log(`${APPLY ? 'Importing' : 'Dry run'}: ${groups.length} main packages from ${path.basename(FILE)} → ${partner.display_name}`);

  const count = { groups: 0, packages: 0, addons: 0 };
  for (const { packages = [], addons = [], ...raw } of groups) {
    const groupBody = await validate(rules.createGroup, raw, raw.name);
    let groupId = groupIds.get(key(raw.name));
    console.log(`\n■ ${raw.name}${groupId ? ' (exists)' : ''}`);
    if (!groupId && APPLY) {
      groupId = (await CatalogueService.createGroup(user.id, groupBody)).id;
      count.groups += 1;
    }

    for (const sub of packages) {
      const label = `${sub.name} · ₹${sub.price}${sub.parts ? ` · ${sub.parts.length} parts (combo)` : ''}${sub.badge ? ` · ${sub.badge}` : ''}`;
      if (packageNames.has(key(sub.name))) {
        console.log(`   skip    ${label} (already exists)`);
        continue;
      }
      const body = await validate(rules.createPackage, { ...sub, group_id: groupId || undefined }, sub.name);
      if (APPLY) {
        await CatalogueService.createPackage(user.id, body);
        count.packages += 1;
      }
      console.log(`   ${APPLY ? 'created' : 'ok     '} ${label}`);
    }

    for (const addon of addons) {
      const label = `+ add-on ${addon.name} · ₹${addon.price}`;
      if (groupId && addonNames.has(`${groupId}:${key(addon.name)}`)) {
        console.log(`   skip    ${label} (already exists)`);
        continue;
      }
      const body = await validate(rules.createAddon, { ...addon, group_id: groupId || undefined }, addon.name);
      if (APPLY) {
        await CatalogueService.createAddon(user.id, body);
        count.addons += 1;
      }
      console.log(`   ${APPLY ? 'created' : 'ok     '} ${label}`);
    }
  }
  console.log(
    APPLY
      ? `\nDone: ${count.groups} main packages, ${count.packages} sub packages, ${count.addons} add-ons created.`
      : '\nNothing was changed. Add --apply to create them.'
  );
};

main()
  .catch((err) => {
    console.error(`Error: ${err.message}`);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
