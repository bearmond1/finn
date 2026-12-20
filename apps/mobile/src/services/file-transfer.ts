import { Platform } from 'react-native';
import { Directory, File } from 'expo-file-system';

export interface SaveExportFileResult {
  saved: boolean;
  canceled: boolean;
  locationLabel?: string;
}

export type PickImportFileResult =
  | { canceled: true }
  | { canceled: false; fileName: string; content: string };

function isPickerCancelError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const lower = msg.toLowerCase();
  return lower.includes('cancel') || lower.includes('abort') || lower.includes('user denied');
}

function saveExportFileWeb(
  fileName: string,
  mimeType: string,
  content: string
): SaveExportFileResult {
  const doc = (globalThis as { document?: Document }).document;
  if (!doc || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    throw new Error('Browser file download is unavailable in this environment.');
  }
  const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const link = doc.createElement('a');
  link.href = url;
  link.download = fileName;
  doc.body.appendChild(link);
  link.click();
  doc.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { saved: true, canceled: false, locationLabel: fileName };
}

function pickImportFileWeb(): Promise<PickImportFileResult> {
  return new Promise((resolve, reject) => {
    const doc = (globalThis as { document?: Document }).document;
    if (!doc) {
      reject(new Error('Browser file picker is unavailable in this environment.'));
      return;
    }
    const input = doc.createElement('input');
    input.type = 'file';
    input.accept = '.csv,.json,text/csv,application/json';
    input.style.display = 'none';

    let settled = false;
    const finish = (res: PickImportFileResult) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(res);
    };

    input.onchange = async () => {
      const picked = input.files?.[0];
      if (!picked) {
        finish({ canceled: true });
        return;
      }
      try {
        const content = await picked.text();
        finish({ canceled: false, fileName: picked.name, content });
      } catch (err) {
        input.remove();
        reject(err);
      }
    };

    input.addEventListener('cancel', () => finish({ canceled: true }));
    doc.body.appendChild(input);
    input.click();
  });
}

/**
 * Prompts the user to pick a destination folder and writes the exported CSV/JSON file.
 */
export async function saveExportFile(
  fileName: string,
  mimeType: string,
  content: string
): Promise<SaveExportFileResult> {
  if (Platform.OS === 'web') {
    return saveExportFileWeb(fileName, mimeType, content);
  }

  let dir: Directory;
  try {
    dir = await Directory.pickDirectoryAsync();
  } catch (err) {
    if (isPickerCancelError(err)) {
      return { saved: false, canceled: true };
    }
    throw err;
  }

  const outFile = dir.createFile(fileName, mimeType);
  await outFile.write(content);
  return {
    saved: true,
    canceled: false,
    locationLabel: outFile.name || fileName,
  };
}

/**
 * Opens the system file picker and reads the chosen CSV or JSON file as UTF-8 text.
 */
export async function pickImportFileText(): Promise<PickImportFileResult> {
  if (Platform.OS === 'web') {
    return pickImportFileWeb();
  }

  // Use '*/*' because Android file managers inconsistently tag .csv MIME types
  const res = await File.pickFileAsync({ mimeTypes: ['*/*'] });
  if (res.canceled || !res.result) {
    return { canceled: true };
  }

  const content = await res.result.text();
  return {
    canceled: false,
    fileName: res.result.name || 'import-file',
    content,
  };
}
