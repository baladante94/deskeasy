<p align="center">
  <img src="deskeasy/icon.png" alt="DeskEasy" width="96">
</p>

<h1 align="center">DeskEasy</h1>

<p align="center">
  <b>The browser toolkit for Frappe & ERPNext developers and consultants.</b><br>
  Works on Frappe v15 and v16 · Chrome, Edge and Brave · Free and open source
</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/bnibgaanaemplgmnlgimehepncpbpcdi"><img src="https://img.shields.io/badge/Chrome%20Web%20Store-Install-14b8a6?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Install from the Chrome Web Store"></a>
  <a href="https://youtu.be/fqtlQOIfLTk"><img src="https://img.shields.io/badge/Watch-2%20min%20demo-ff2e97?style=for-the-badge&logo=youtube&logoColor=white" alt="Watch the demo on YouTube"></a>
</p>

<p align="center">
  <img src="screenshots/magic-filler-demo.gif" alt="AI Magic Filler filling an ERPNext form in one shortcut" width="820">
</p>

DeskEasy injects a suite of power-user tools directly into the Frappe UI, saving you hours of time on debugging, data entry, and configuration. Every tool can be switched on or off from the extension popup.

## 💡 What you can do with it

- **Copy user permissions from one user to another in ERPNext:** select them in the User Permission list, copy, change the user once, paste. [Data Teleport](#5--data-teleport)
- **Move custom fields between Frappe sites without fixtures:** copy them from the Custom Field list on one site and paste them on the other. [Data Teleport](#5--data-teleport)
- **Copy items, customers or other records from one ERPNext site to another without CSV or Data Import:** the linked masters they need come along. [Data Teleport](#5--data-teleport)
- **Compare and copy settings between dev, staging and production:** see only what differs and untick what you want to keep. [Data Teleport](#5--data-teleport)
- **Find the fieldname of any field in ERPNext:** hover over it on the form. [X-Ray Specs](#1--x-ray-specs)
- **Fill an ERPNext form with test data:** one shortcut, using your own AI key. [Magic Filler](#3--magic-filler-ai-powered)
- **Open a linked record without leaving the form:** Alt+click the link. [Glance](#9--glance)

## 📸 Screenshots

| | |
|:---:|:---:|
| <img src="screenshots/1-xray.png" alt="X-Ray field badges with custom fields highlighted"><br>**X-Ray:** fieldnames, types and options, custom fields ★ | <img src="screenshots/2-quick-customize.png" alt="Quick Customize opens the field in Customize Form"><br>**Quick Customize:** click a field, land on it in Customize Form |
| <img src="screenshots/3-magic-filler.png" alt="Magic Filler filled an Address form"><br>**AI Magic Filler:** realistic test data in one shortcut | <img src="screenshots/4-teleport.png" alt="Teleport paste dialog with existing-record options"><br>**Data Teleport:** move records between sites, safely |
| <img src="screenshots/5-link-peek-perms.png" alt="Link Peek preview and Perm Inspector"><br>**Link Peek + Perm Inspector** | <img src="screenshots/6-popup.png" alt="DeskEasy popup with tool toggles and AI settings"><br>**The popup:** every tool is one toggle away |
| <img src="screenshots/7-glance.png" alt="Glance overlay previewing a linked Patient record on top of a Consultation"><br>**Glance:** Alt+click any link, preview and edit the record in an overlay | <img src="screenshots/8-glance-notice.png" alt="Glance save notice offering a Refresh"><br>**Glance save notice:** one click refreshes just that record |

## ✨ Features

### 1. 🩻 X-Ray Specs
Hover over any field to instantly see its internal metadata.
- Displays **Fieldname**, **Fieldtype**, and **Options** (e.g., `status | Select : Open, Closed`).
- **Context-Aware:** Works on Forms, Child Tables, and **Pop-up Dialogs**.
- **Clipboard Action:** One-click to copy the fieldname or value.
- **⚙️ Quick Customize:** Every field gets a gear that opens Customize Form for its DocType (the child DocType for fields in a table row) with that field already selected. Custom DocTypes open in the DocType form instead.
- **↗️ Customize Target:** Link, Table, and Table MultiSelect fields also get an arrow that opens Customize Form for the DocType they point to.
- **★ Custom Fields:** Custom fields get a purple badge with a star, so a site's customizations stand out.
- Stays out of the Customize Form / DocType form builder, so dragging fields around isn't cluttered.

### 2. 📋 Field Clipboard
Copy a field value or child table rows and paste them into the same field on another form or another site.
- **Copy Entire Table** or **Copy Selected Rows**.
- Pasting rows removes the empty starter row a new form begins with, then appends. Rows you've filled in are kept.
- The clipboard stays after pasting, so you can paste into several documents. Use **Clear Clipboard** when done.

### 3. 🪄 Magic Filler (AI-powered)
Fill a whole form with realistic test data in one shortcut.
- Uses your own API key: **Gemini** (free tier works), **OpenAI**, or **Claude**. Set it under AI Settings in the popup.
- Respects field types: Select values always come from the field's own options, dates use ISO format, checks are 0/1.
- Leaves Link fields empty instead of inventing records that don't exist.
- Skips hidden, read-only, and layout fields. Works inside dialogs too.

### 4. 👻 Reveal Hidden Fields
Debug visibility rules without touching the code.
- Toggles `hidden=1` fields to be visible.
- Adds a visual `(Hidden)` tag to identify debug fields.
- Highlights wrapper borders for clarity.

### 5. 📦 Data Teleport
Move data between instances (e.g., Production to Local) without CSV imports.
1. Go to any List View.
2. Select rows.
3. Click **Teleport > Copy Selected**.
4. Go to another instance and click **Teleport > Paste Docs**.
5. *DeskEasy handles dependency cleanup (removing `owner`, timestamps, etc.) automatically and maps `company` to the target site's default.*

**Review before paste.** Paste opens the copied records as a grid, one row per record. Click any cell to edit it; Link cells search the site you're pasting into, so you can swap user A for user B or pick a different warehouse. Values that don't exist on this site show in red, including the DocType a copied Custom Field (or any field definition) links to. Untick a record to leave it out. To change a field in every record at once, use **Change a field**: pick the field (child table columns too), optionally only where it has a certain value, and set the new value. Works within the same site as well, so it doubles as a quick data import without a spreadsheet, for example copying 20 user permissions from one user to another.

If some records already exist on the target site, DeskEasy tells you which ones and lets you **Skip** them, **Update existing** (child tables are replaced), or **Insert as new copy**.

**Linked records come along.** When you copy, DeskEasy also grabs the masters your records point to (Item, Item Group, UOM, Price List, Supplier Group and so on, up to three levels deep). On paste, the ones the target site doesn't have are created first, in the right order. Suppliers and customers come along when both sites name them by supplier or customer name. Users, roles, companies, accounts, cost centers, warehouses and transactions are never created this way.

Anything still missing shows up in one list before a single record is written. For each one choose **Map to existing**, **Leave empty** or **Skip records using it**. Leaving a mandatory field in a table row empty drops that row. Created the missing record in another tab? Click **Check again**. Company links, child rows included, always point to the target site's default company.

If the target site still rejects a record (for example a custom rule that needs a field the source site doesn't have), click **Open in form**. The record opens as a filled-in new form; fix it, save, and the paste carries on.

**Settings too.** On any settings page (Selling Settings, Stock Settings, System Settings and the like) the Teleport menu has **Copy Settings** and **Paste Settings**. Paste shows only the settings that differ, side by side, so you can untick the ones to keep. Linked records are created, mapped or left empty the same way as above. Handy for keeping dev, staging, QA and production in step. Passwords and attachments are never copied.

Also lets you download the selected rows as CSV or JSON.

### 6. 🔗 Link Peek
Hover over any Link field to preview the linked document without leaving the form.

### 7. 📐 Schema Export
Need a list of fields for documentation or a client script?
- Exports a clean list of valid data fields for the current DocType.
- Automatically ignores layout elements (Section Breaks, Column Breaks, Spacers).

### 8. 🔐 Perm Inspector
See at a glance what the current user can do on the open DocType: Read, Write, Create, Delete, Submit, Cancel, and Amend.

### 9. 👀 Glance
Preview any record without opening a new tab. Hold `Alt` (`Option` on Mac) and click a link in a list row, a Link field or the timeline, and the full form opens in an overlay on top of your current page.
- Press `Esc` to close it, or use **Open in tab** to keep it.
- Same-origin preview, so it shows the real form with all fields, not a summary. You can edit and save right inside it, then press `Esc` and carry on.
- If you saved something, a small notice offers **Refresh**. It updates just that record (link titles and fetched fields) on the page behind it and keeps your unsaved edits. On a list view it reloads the list. Nothing refreshes on its own.
- Works on Frappe v15 and v16.

## ⌨️ Shortcuts

| Action | Windows / Linux | Mac |
| :--- | :--- | :--- |
| **Magic Filler** | `Alt` + `Shift` + `F` | `Cmd` or `Option` + `Shift` + `F` |
| **Glance** | `Alt` + click a link | `Option` + click a link |
| **Other tools** | *Toggle in popup* | *Toggle in popup* |

## 📦 Installation

### From the Chrome Web Store (recommended)
Install from the **[Chrome Web Store](https://chromewebstore.google.com/detail/bnibgaanaemplgmnlgimehepncpbpcdi)**. It works in Chrome, Edge and Brave, and updates automatically.

### From source
1. Clone or download this repository.
2. Open your browser and navigate to `chrome://extensions`.
3. Enable **Developer Mode** (top right).
4. Click **Load Unpacked**.
5. Select the `deskeasy` folder.

## ⚖️ Disclaimer
DeskEasy is an independent, community-built tool. It is not affiliated with, endorsed by or sponsored by Frappe Technologies. Frappe and ERPNext are trademarks of their respective owners and are used only to describe what the extension works with.

## 🔒 Privacy
DeskEasy only runs on Frappe desk pages (`/app` on v15, `/desk` on v16), never on other websites. It has no analytics and no servers of its own. Full details: [Privacy Policy](PRIVACY.md).

Your AI key is stored locally in the browser and is only sent to the AI provider you choose, and only when you run Magic Filler.

## 🤝 Contributing

Found a bug? The X-Ray logic is sensitive to DOM changes in Frappe.
1. Fork the repo.
2. Create a feature branch.
3. Submit a Pull Request.

**License:** MIT
**Built for the Frappe Community.**
