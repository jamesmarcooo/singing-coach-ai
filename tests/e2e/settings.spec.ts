import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { en } from "../../src/ui/i18n/en";
// Brings the typed `window.__scai` global into scope.
import type {} from "../../src/debug";

async function openSettings(page: Page) {
  await page.goto("/?debug=1#/settings");
  await expect(page.getByRole("heading", { name: en.settingsTitle, exact: true })).toBeVisible();
  await page.waitForFunction(() => window.__scai?.repo);
}

const setSpeakingMidi = (page: Page, speakingMidi: number) =>
  page.evaluate(async (midi) => {
    await window.__scai!.repo!.profile.upsert({ speakingMidi: midi });
  }, speakingMidi);

const speakingMidi = (page: Page) =>
  page.evaluate(async () => (await window.__scai!.repo!.profile.get())?.speakingMidi);

/** Clicks export and returns the downloaded file. */
async function exportBackup(page: Page) {
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: en.exportBackup }).click();
  const download = await downloading;
  return { name: download.suggestedFilename(), bytes: await readFile(await download.path()) };
}

const chooseBackup = (page: Page, name: string, buffer: Buffer) =>
  page
    .getByLabel(en.importBackup)
    .setInputFiles({ name, mimeType: "application/octet-stream", buffer });

test("export then import restores data", async ({ page }) => {
  await openSettings(page);
  await setSpeakingMidi(page, 50);
  const backup = await exportBackup(page);
  expect(backup.name).toMatch(/^singing-coach-backup-\d{4}-\d{2}-\d{2}\.sqlite$/);
  await setSpeakingMidi(page, 60);

  // A marker that only a reload clears.
  await page.evaluate(() => Object.assign(window, { beforeImport: true }));
  page.once("dialog", (dialog) => {
    expect(dialog.message()).toBe(en.importConfirm);
    void dialog.accept();
  });
  await chooseBackup(page, backup.name, backup.bytes);
  await page.waitForFunction(() => !("beforeImport" in window) && window.__scai?.repo);

  expect(await speakingMidi(page)).toBe(50);
});

test("cancelling the confirmation keeps the current data", async ({ page }) => {
  await openSettings(page);
  await setSpeakingMidi(page, 50);
  const backup = await exportBackup(page);
  await setSpeakingMidi(page, 60);

  const dismissed = page.waitForEvent("dialog").then((dialog) => dialog.dismiss());
  await chooseBackup(page, backup.name, backup.bytes);
  await dismissed;

  expect(await speakingMidi(page)).toBe(60);
});

test("bad file shows message", async ({ page }) => {
  await openSettings(page);
  await setSpeakingMidi(page, 50);
  page.once("dialog", (dialog) => void dialog.accept());
  await chooseBackup(page, "notes.sqlite", Buffer.from("just some notes, renamed"));

  await expect(page.getByRole("alert")).toHaveText(en.backupNotSqlite);
  expect(await speakingMidi(page)).toBe(50);
});

test("a damaged file is turned down by the database worker", async ({ page }) => {
  await openSettings(page);
  await setSpeakingMidi(page, 50);
  const bytes = Buffer.alloc(4096, 0xab);
  bytes.write("SQLite format 3\0");
  page.once("dialog", (dialog) => void dialog.accept());
  await chooseBackup(page, "damaged.sqlite", bytes);

  await expect(page.getByRole("alert")).toHaveText(en.backupCorrupt);
  expect(await speakingMidi(page)).toBe(50);
});

test("last backup shows after export", async ({ page }) => {
  await openSettings(page);
  await expect(page.getByText(en.noBackupYet)).toBeVisible();
  await exportBackup(page);

  const today = await page.evaluate(() => new Date().toLocaleDateString());
  await expect(page.getByText(en.lastBackup(today))).toBeVisible();
  await page.reload();
  await expect(page.getByText(en.lastBackup(today))).toBeVisible();
});

test("the reference tone choice is remembered", async ({ page }) => {
  await openSettings(page);
  await expect(page.getByRole("radio", { name: en.timbreSoft })).toBeChecked();
  await page.getByRole("radio", { name: en.timbrePure }).check();
  await expect
    .poll(() => page.evaluate(() => window.__scai!.repo!.settings.get("timbre")))
    .toBe("pure");
  await page.reload();
  await expect(page.getByRole("radio", { name: en.timbrePure })).toBeChecked();
});

test("a tone choice that can't be saved is not left showing", async ({ page }) => {
  await openSettings(page);
  await expect(page.getByRole("radio", { name: en.timbreSoft })).toBeChecked();
  // The screen shares this Repo object.
  await page.evaluate(() => {
    window.__scai!.repo!.settings.set = () => Promise.reject(new Error("storage failed"));
  });
  // click, not check: the choice may be reverted before check() could confirm it.
  await page.getByRole("radio", { name: en.timbrePure }).click();

  await expect(page.getByRole("alert")).toHaveText(en.settingsFailed);
  await expect(page.getByRole("radio", { name: en.timbreSoft })).toBeChecked();
});
