import Papa from 'papaparse';
import { validateHeaders } from './csvSchema';

function parseDutchDate(rawValue) {
  if (!rawValue) return null;
  const value = String(rawValue).trim();

  const dashParts = value.split('-');
  if (dashParts.length === 3 && dashParts[0].length === 2) {
    const [day, month, year] = dashParts.map(Number);
    if (!Number.isNaN(day) && !Number.isNaN(month) && !Number.isNaN(year)) {
      const date = new Date(year, month - 1, day);
      if (!Number.isNaN(date.getTime())) return date;
    }
  }

  const isoDate = new Date(value);
  if (!Number.isNaN(isoDate.getTime())) {
    return isoDate;
  }

  return null;
}

function sanitizeRow(row, headers) {
  const output = {};
  headers.forEach((header) => {
    output[header] = row?.[header] ?? '';
  });
  return output;
}

function normalizeString(value) {
  return (value ?? '').toString().trim();
}

export async function parseTripsCsv(file) {
  if (!file) {
    throw new Error('No CSV file selected.');
  }

  return new Promise((resolve, reject) => {
    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      worker: true,
      complete: (results) => {
        const headers = results.meta?.fields || [];
        const schemaCheck = validateHeaders(headers);

        if (!schemaCheck.isValid) {
          reject(
            new Error(
              `Missing required columns: ${schemaCheck.missingRequired.join(', ')}`
            )
          );
          return;
        }

        const parseErrors = (results.errors || []).map((entry) => {
          const line = Number.isFinite(entry.row) ? entry.row + 2 : '?';
          return `Line ${line}: ${entry.message}`;
        });

        const originalRows = (results.data || []).map((row) => sanitizeRow(row, schemaCheck.headers));

        const trips = originalRows.map((row, rowIndex) => {
          const dateRaw = normalizeString(row.Datum);
          const date = parseDutchDate(dateRaw);

          return {
            rowIndex,
            date,
            dateLabel: dateRaw,
            checkIn: normalizeString(row['Check in']),
            checkOut: normalizeString(row['Check uit']),
            from: normalizeString(row.Vertrek),
            to: normalizeString(row.Bestemming),
            transactie: normalizeString(row.Transactie),
            product: normalizeString(row.Product),
            class: normalizeString(row.Kl),
            note: normalizeString(row.Opmerking)
          };
        });

        const invalidDateRows = trips
          .filter((trip) => !trip.date)
          .map((trip) => trip.rowIndex + 2);

        resolve({
          headers: schemaCheck.headers,
          unknownHeaders: schemaCheck.unknownHeaders,
          parseErrors,
          invalidDateRows,
          originalRows,
          trips
        });
      },
      error: (error) => {
        reject(new Error(error?.message || 'Failed to parse CSV file.'));
      }
    });
  });
}
