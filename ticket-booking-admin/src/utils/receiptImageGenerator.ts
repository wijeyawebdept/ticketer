export interface ReceiptPassData {
  seatLabel: string;
  section?: string;
  ticketCode?: string;
  qrBase64?: string;
}

export interface SingleTicketQrImageData {
  qrBase64: string;
  bookingReference: string;
  eventName?: string;
  eventDate?: string;
  eventTime?: string;
  venueName?: string;
  seatLabel: string;
  section?: string;
  ticketCode?: string;
  issuedAt?: string;
  passIndex?: number;
  totalPasses?: number;
  customerName?: string;
}

export interface ReceiptImageData {
  bookingReference: string;
  statusLabel?: string;
  eventName?: string;
  eventDate?: string;
  eventTime?: string;
  venueName?: string;
  ticketCount?: number;
  passes?: ReceiptPassData[];
  fallbackLines?: string[];
  fallbackQrBase64?: string;
  amountFormatted: string;
  discountLabel?: string;
  discountFormatted?: string;
  paymentStatus?: string;
  transactionId?: string;
  paymentDate?: string;
  issuedAt?: string;
}

const loadImage = (src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });

const drawRoundedRect = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) => {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
};

const wrapText = (
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] => {
  if (!text) return [''];
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else {
      if (current) lines.push(current);
      // Break overly long single tokens (e.g. transaction IDs)
      if (ctx.measureText(word).width > maxWidth) {
        let chunk = '';
        for (const ch of word) {
          if (ctx.measureText(chunk + ch).width <= maxWidth) {
            chunk += ch;
          } else {
            if (chunk) lines.push(chunk);
            chunk = ch;
          }
        }
        current = chunk;
      } else {
        current = word;
      }
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [''];
};

const triggerBlobDownload = (canvas: HTMLCanvasElement, filename: string): Promise<void> =>
  new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Failed to render PNG image'));
          return;
        }
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename.endsWith('.png') ? filename : `${filename}.png`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        setTimeout(() => URL.revokeObjectURL(url), 1500);
        resolve();
      },
      'image/png',
      1.0
    );
  });

/**
 * Renders the complete branded Ticketer e-ticket & payment receipt as a crisp 2x PNG image
 * and triggers a browser download. Uses pure HTML5 Canvas (zero external libraries) so it
 * works reliably across desktop browsers, iOS Safari, and Android Chrome.
 */
export async function downloadReceiptAsImage(data: ReceiptImageData): Promise<void> {
  const WIDTH = 640;
  const SCALE = 2;
  const PAD = 32;
  const CONTENT_W = WIDTH - PAD * 2;
  const FONT_SANS = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
  const FONT_MONO = '"SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace';

  // Preload QR images
  const passes = data.passes || [];
  const loadedPassQrs: (HTMLImageElement | null)[] = await Promise.all(
    passes.map(async (p) => {
      const b64 = p.qrBase64 || data.fallbackQrBase64;
      if (!b64) return null;
      try {
        return await loadImage(`data:image/png;base64,${b64}`);
      } catch {
        return null;
      }
    })
  );

  let fallbackQrImg: HTMLImageElement | null = null;
  if (passes.length === 0 && data.fallbackQrBase64) {
    try {
      fallbackQrImg = await loadImage(`data:image/png;base64,${data.fallbackQrBase64}`);
    } catch {
      fallbackQrImg = null;
    }
  }

  // Build rows for Event Details and Payment Details
  const eventRows: { label: string; value: string }[] = [];
  if (data.eventName) eventRows.push({ label: 'Event', value: data.eventName });
  if (data.eventDate) eventRows.push({ label: 'Date', value: data.eventDate });
  if (data.eventTime) eventRows.push({ label: 'Time', value: data.eventTime });
  if (data.venueName) eventRows.push({ label: 'Venue', value: data.venueName });
  if (data.ticketCount != null) eventRows.push({ label: 'Tickets', value: String(data.ticketCount) });

  const paymentRows: { label: string; value: string; accent?: boolean }[] = [
    { label: 'Amount Paid', value: data.amountFormatted, accent: true },
  ];
  if (data.discountFormatted) {
    paymentRows.push({
      label: data.discountLabel || 'Discount',
      value: data.discountFormatted,
    });
  }
  paymentRows.push({ label: 'Status', value: data.paymentStatus || 'PAID' });
  if (data.transactionId) paymentRows.push({ label: 'Transaction ID', value: data.transactionId });
  if (data.paymentDate) paymentRows.push({ label: 'Payment Date', value: data.paymentDate });

  // Measure canvas height accurately with a scratch context
  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d');
  if (!mCtx) throw new Error('Canvas 2D context unavailable');

  const measureKeyValRowsHeight = (rows: { label: string; value: string }[]) => {
    mCtx.font = `700 14px ${FONT_SANS}`;
    let h = 0;
    for (const row of rows) {
      const valueLines = wrapText(mCtx, row.value, CONTENT_W * 0.62);
      h += Math.max(30, valueLines.length * 19 + 14);
    }
    return h;
  };

  let totalHeight = 0;
  const HEADER_H = 104;
  const REF_BAND_H = 128;
  totalHeight += HEADER_H + REF_BAND_H;

  if (eventRows.length > 0) {
    totalHeight += 24 + 22 + measureKeyValRowsHeight(eventRows) + 18;
  }

  const PASS_CARD_H = 148;
  const PASS_GAP = 14;
  const hasTicketsSection = passes.length > 0 || (data.fallbackLines && data.fallbackLines.length > 0) || Boolean(fallbackQrImg);
  if (hasTicketsSection) {
    totalHeight += 24 + 24; // section top padding + label
    if (passes.length > 0) {
      totalHeight += passes.length * PASS_CARD_H + Math.max(0, passes.length - 1) * PASS_GAP;
    } else {
      const fallbackRows = (data.fallbackLines || []).map((line) => ({ label: 'Ticket', value: line }));
      totalHeight += measureKeyValRowsHeight(fallbackRows);
      if (fallbackQrImg) totalHeight += 180;
    }
    totalHeight += 22;
  }

  totalHeight += 24 + 22 + measureKeyValRowsHeight(paymentRows) + 22;
  const FOOTER_H = 88;
  totalHeight += FOOTER_H;

  // Create final high-DPI canvas
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH * SCALE;
  canvas.height = totalHeight * SCALE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  ctx.scale(SCALE, SCALE);

  // Outer card background
  ctx.fillStyle = '#1b222c';
  ctx.fillRect(0, 0, WIDTH, totalHeight);

  // 1. Header band
  const grad = ctx.createLinearGradient(0, 0, WIDTH * 0.75, HEADER_H);
  grad.addColorStop(0, '#33101c');
  grad.addColorStop(1, '#1b222c');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, WIDTH, HEADER_H);

  ctx.fillStyle = '#ff1955';
  ctx.fillRect(0, HEADER_H - 3, WIDTH, 3);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 30px ${FONT_SANS}`;
  ctx.fillText('T I C K E T E R', WIDTH / 2, 50);

  ctx.fillStyle = 'rgba(255,255,255,0.52)';
  ctx.font = `700 11px ${FONT_SANS}`;
  ctx.fillText('OFFICIAL E-TICKET  ·  PAYMENT RECEIPT', WIDTH / 2, 78);

  let y = HEADER_H;

  // 2. Status pill + Booking Reference band
  const statusText = `✓  ${data.statusLabel || 'PAYMENT CONFIRMED'}`;
  ctx.font = `700 12px ${FONT_SANS}`;
  const pillTextW = ctx.measureText(statusText).width;
  const pillW = pillTextW + 34;
  const pillH = 28;
  const pillX = (WIDTH - pillW) / 2;
  const pillY = y + 20;

  drawRoundedRect(ctx, pillX, pillY, pillW, pillH, 14);
  ctx.fillStyle = 'rgba(102, 187, 106, 0.14)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(102, 187, 106, 0.5)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = '#7bd88f';
  ctx.textAlign = 'center';
  ctx.fillText(statusText, WIDTH / 2, pillY + 18);

  ctx.fillStyle = 'rgba(255,255,255,0.48)';
  ctx.font = `700 11px ${FONT_SANS}`;
  ctx.fillText('BOOKING REFERENCE', WIDTH / 2, pillY + 52);

  ctx.fillStyle = '#ff1955';
  ctx.font = `800 28px ${FONT_MONO}`;
  ctx.fillText(data.bookingReference || 'N/A', WIDTH / 2, pillY + 86);

  y += REF_BAND_H;

  const drawDivider = () => {
    ctx.strokeStyle = 'rgba(255,255,255,0.09)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(WIDTH, y);
    ctx.stroke();
  };

  const drawSectionLabel = (label: string) => {
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.font = `700 11px ${FONT_SANS}`;
    ctx.fillText(label.toUpperCase(), PAD, y);
    y += 20;
  };

  const drawKeyValueRows = (rows: { label: string; value: string; accent?: boolean }[]) => {
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      ctx.font = `700 14px ${FONT_SANS}`;
      const valueLines = wrapText(ctx, row.value, CONTENT_W * 0.62);
      const rowH = Math.max(30, valueLines.length * 19 + 14);

      ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.font = `500 13px ${FONT_SANS}`;
      ctx.fillText(row.label, PAD, y + 18);

      ctx.textAlign = 'right';
      ctx.fillStyle = row.accent ? '#ff1955' : '#ffffff';
      ctx.font = `700 14px ${FONT_SANS}`;
      valueLines.forEach((line, lineIdx) => {
        ctx.fillText(line, WIDTH - PAD, y + 18 + lineIdx * 19);
      });

      y += rowH;

      if (i < rows.length - 1) {
        ctx.strokeStyle = 'rgba(255,255,255,0.06)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(PAD, y);
        ctx.lineTo(WIDTH - PAD, y);
        ctx.stroke();
      }
    }
  };

  // 3. Event Details
  if (eventRows.length > 0) {
    drawDivider();
    y += 24;
    drawSectionLabel('Event Details');
    drawKeyValueRows(eventRows);
    y += 18;
  }

  // 4. E-Tickets & QR Codes
  if (hasTicketsSection) {
    drawDivider();
    y += 24;
    drawSectionLabel('E-Tickets & QR Codes');
    y += 4;

    if (passes.length > 0) {
      passes.forEach((pass, idx) => {
        const cardX = PAD;
        const cardY = y;
        const cardW = CONTENT_W;
        const cardH = PASS_CARD_H;

        drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 12);
        ctx.fillStyle = '#151a22';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,25,85,0.32)';
        ctx.lineWidth = 1;
        ctx.stroke();

        // Dashed separator before QR column
        const qrColW = 148;
        const dividerX = cardX + cardW - qrColW;
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = 'rgba(255,255,255,0.22)';
        ctx.beginPath();
        ctx.moveTo(dividerX, cardY + 12);
        ctx.lineTo(dividerX, cardY + cardH - 12);
        ctx.stroke();
        ctx.restore();

        // Left info column
        const textX = cardX + 20;
        const textMaxW = dividerX - textX - 14;
        ctx.textAlign = 'left';

        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        ctx.font = `700 10px ${FONT_SANS}`;
        ctx.fillText(`PASS ${idx + 1} OF ${passes.length}`, textX, cardY + 28);

        ctx.fillStyle = '#ffffff';
        ctx.font = `800 19px ${FONT_SANS}`;
        const seatLines = wrapText(ctx, pass.seatLabel, textMaxW).slice(0, 2);
        seatLines.forEach((l, li) => {
          ctx.fillText(l, textX, cardY + 56 + li * 22);
        });

        const afterSeatY = cardY + 56 + (seatLines.length - 1) * 22;
        if (pass.section) {
          ctx.fillStyle = 'rgba(255,255,255,0.58)';
          ctx.font = `500 12px ${FONT_SANS}`;
          ctx.fillText(`Section: ${pass.section}`, textX, afterSeatY + 22);
        }

        if (pass.ticketCode) {
          ctx.fillStyle = '#fcd0a5';
          ctx.font = `700 14px ${FONT_MONO}`;
          ctx.fillText(pass.ticketCode, textX, cardY + cardH - 22);
        }

        // Right QR column
        const qrImg = loadedPassQrs[idx];
        const qrBoxSize = 104;
        const qrBoxX = dividerX + (qrColW - qrBoxSize) / 2;
        const qrBoxY = cardY + 14;
        if (qrImg) {
          drawRoundedRect(ctx, qrBoxX, qrBoxY, qrBoxSize, qrBoxSize, 8);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.drawImage(qrImg, qrBoxX + 6, qrBoxY + 6, qrBoxSize - 12, qrBoxSize - 12);

          ctx.textAlign = 'center';
          ctx.fillStyle = 'rgba(255,255,255,0.45)';
          ctx.font = `700 8px ${FONT_SANS}`;
          ctx.fillText('SCAN AT ENTRANCE', dividerX + qrColW / 2, cardY + cardH - 12);
        }

        y += cardH + (idx < passes.length - 1 ? PASS_GAP : 0);
      });
    } else {
      const fallbackRows = (data.fallbackLines || []).map((line) => ({ label: 'Ticket', value: line }));
      drawKeyValueRows(fallbackRows);
      if (fallbackQrImg) {
        const qrBoxSize = 152;
        const qrBoxX = (WIDTH - qrBoxSize) / 2;
        const qrBoxY = y + 16;
        drawRoundedRect(ctx, qrBoxX, qrBoxY, qrBoxSize, qrBoxSize, 10);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.drawImage(fallbackQrImg, qrBoxX + 8, qrBoxY + 8, qrBoxSize - 16, qrBoxSize - 16);
        y += 180;
      }
    }

    y += 22;
  }

  // 5. Payment Details
  drawDivider();
  y += 24;
  drawSectionLabel('Payment Details');
  drawKeyValueRows(paymentRows);
  y += 22;

  // 6. Footer band
  drawDivider();
  ctx.fillStyle = '#151a22';
  ctx.fillRect(0, y, WIDTH, FOOTER_H);

  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(255,255,255,0.48)';
  ctx.font = `500 11px ${FONT_SANS}`;
  ctx.fillText(
    'Present the QR code of each pass at the venue entrance. This e-ticket is your proof of purchase.',
    WIDTH / 2,
    y + 34
  );

  ctx.fillStyle = '#ff1955';
  ctx.font = `800 13px ${FONT_SANS}`;
  ctx.fillText('T I C K E T E R . L K', WIDTH / 2, y + 62);

  // Subtle outer accent border
  ctx.strokeStyle = 'rgba(255,25,85,0.45)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, WIDTH - 2, totalHeight - 2);

  const safeRef = (data.bookingReference || 'ticket').replace(/[^a-zA-Z0-9_-]/g, '');
  await triggerBlobDownload(canvas, `Ticketer_Receipt_${safeRef}.png`);
}

/**
 * Renders a single branded, scannable e-ticket QR PNG containing Event Name,
 * Date & Time, Venue, Row & Seat, Section, Booking Reference, Ticket Code, and Issued Time.
 */
export async function downloadLabeledTicketQrImage(ticket: SingleTicketQrImageData): Promise<void> {
  const WIDTH = 500;
  const SCALE = 2;
  const PAD = 30;
  const CONTENT_W = WIDTH - PAD * 2;
  const FONT_SANS = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
  const FONT_MONO = '"SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace';

  let qrImg: HTMLImageElement | null = null;
  if (ticket.qrBase64) {
    try {
      qrImg = await loadImage(`data:image/png;base64,${ticket.qrBase64}`);
    } catch {
      qrImg = null;
    }
  }

  // Measure dynamic text heights so nothing ever overlaps
  const mCanvas = document.createElement('canvas');
  const mCtx = mCanvas.getContext('2d');
  if (!mCtx) throw new Error('Canvas 2D context unavailable');

  mCtx.font = `800 20px ${FONT_SANS}`;
  const titleLines = wrapText(mCtx, ticket.eventName || 'Event Ticket', CONTENT_W).slice(0, 2);

  mCtx.font = `500 13px ${FONT_SANS}`;
  const eventDateLine = [ticket.eventDate, ticket.eventTime].filter(Boolean).join('  ·  ');
  const venueLines = ticket.venueName ? wrapText(mCtx, ticket.venueName, CONTENT_W - 12).slice(0, 2) : [];

  mCtx.font = `800 19px ${FONT_SANS}`;
  const seatLines = wrapText(mCtx, ticket.seatLabel, CONTENT_W - 28).slice(0, 2);

  const HEADER_H = 88;
  let yCalc = HEADER_H + 26;
  yCalc += titleLines.length * 25 + 6;
  if (eventDateLine) yCalc += 22;
  if (venueLines.length > 0) yCalc += venueLines.length * 19 + 4;
  yCalc += 16;

  const SEAT_BOX_H = 44 + seatLines.length * 23 + (ticket.section ? 18 : 0);
  yCalc += SEAT_BOX_H + 22;

  const QR_BOX_SIZE = 224;
  yCalc += QR_BOX_SIZE + 26;

  if (ticket.ticketCode) yCalc += 24;
  if (ticket.issuedAt) yCalc += 22;
  if (ticket.customerName) yCalc += 20;
  yCalc += 44; // footer

  const HEIGHT = Math.max(660, yCalc);

  const canvas = document.createElement('canvas');
  canvas.width = WIDTH * SCALE;
  canvas.height = HEIGHT * SCALE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  ctx.scale(SCALE, SCALE);

  // Background
  ctx.fillStyle = '#1b222c';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  // Header band
  const grad = ctx.createLinearGradient(0, 0, WIDTH, HEADER_H);
  grad.addColorStop(0, '#33101c');
  grad.addColorStop(1, '#1b222c');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, WIDTH, HEADER_H);
  ctx.fillStyle = '#ff1955';
  ctx.fillRect(0, HEADER_H - 3, WIDTH, 3);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 24px ${FONT_SANS}`;
  ctx.fillText('T I C K E T E R', WIDTH / 2, 42);

  const passSubtitle =
    ticket.passIndex != null && ticket.totalPasses != null && ticket.totalPasses > 0
      ? `OFFICIAL E-TICKET  ·  PASS ${ticket.passIndex} OF ${ticket.totalPasses}`
      : 'OFFICIAL DIGITAL E-TICKET';
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.font = `700 10px ${FONT_SANS}`;
  ctx.fillText(passSubtitle, WIDTH / 2, 66);

  // Event Name, Date/Time, Venue
  let y = HEADER_H + 30;
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 20px ${FONT_SANS}`;
  titleLines.forEach((line, idx) => {
    ctx.fillText(line, WIDTH / 2, y + idx * 25);
  });
  y += titleLines.length * 25 + 6;

  if (eventDateLine) {
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    ctx.font = `600 13px ${FONT_SANS}`;
    ctx.fillText(eventDateLine, WIDTH / 2, y);
    y += 22;
  }

  if (venueLines.length > 0) {
    ctx.fillStyle = 'rgba(255,255,255,0.58)';
    ctx.font = `500 12.5px ${FONT_SANS}`;
    venueLines.forEach((line, idx) => {
      ctx.fillText(line, WIDTH / 2, y + idx * 19);
    });
    y += venueLines.length * 19 + 4;
  }

  y += 12;

  // Row, Seat, Section & Booking Reference highlight card
  drawRoundedRect(ctx, PAD, y, CONTENT_W, SEAT_BOX_H, 12);
  ctx.fillStyle = '#151a22';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,25,85,0.38)';
  ctx.lineWidth = 1;
  ctx.stroke();

  let boxY = y + 26;
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 19px ${FONT_SANS}`;
  seatLines.forEach((line, idx) => {
    ctx.fillText(line, WIDTH / 2, boxY + idx * 23);
  });
  boxY += seatLines.length * 23;

  if (ticket.section) {
    ctx.fillStyle = 'rgba(255,255,255,0.62)';
    ctx.font = `600 12px ${FONT_SANS}`;
    ctx.fillText(`Section: ${ticket.section}`, WIDTH / 2, boxY);
    boxY += 18;
  }

  ctx.fillStyle = '#ff6b8f';
  ctx.font = `700 12.5px ${FONT_MONO}`;
  ctx.fillText(`Booking Ref: ${ticket.bookingReference}`, WIDTH / 2, boxY + 4);

  y += SEAT_BOX_H + 22;

  // Large crisp QR code on white background
  const qrBoxX = (WIDTH - QR_BOX_SIZE) / 2;
  if (qrImg) {
    drawRoundedRect(ctx, qrBoxX, y, QR_BOX_SIZE, QR_BOX_SIZE, 14);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.drawImage(qrImg, qrBoxX + 12, y + 12, QR_BOX_SIZE - 24, QR_BOX_SIZE - 24);
  }
  y += QR_BOX_SIZE + 28;

  // Ticket Code
  if (ticket.ticketCode) {
    ctx.fillStyle = '#fcd0a5';
    ctx.font = `700 16px ${FONT_MONO}`;
    ctx.fillText(ticket.ticketCode, WIDTH / 2, y);
    y += 24;
  }

  // Customer Name (optional)
  if (ticket.customerName) {
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.font = `600 12px ${FONT_SANS}`;
    ctx.fillText(`Holder: ${ticket.customerName}`, WIDTH / 2, y);
    y += 20;
  }

  // Issued Date & Time
  if (ticket.issuedAt) {
    ctx.fillStyle = 'rgba(255,255,255,0.52)';
    ctx.font = `500 11.5px ${FONT_SANS}`;
    ctx.fillText(`Issued: ${ticket.issuedAt}`, WIDTH / 2, y);
    y += 22;
  }

  // Footer
  ctx.fillStyle = 'rgba(255,255,255,0.42)';
  ctx.font = `700 10px ${FONT_SANS}`;
  ctx.fillText('SCAN QR CODE AT VENUE ENTRANCE  ·  TICKETER.LK', WIDTH / 2, HEIGHT - 18);

  // Subtle outer accent border
  ctx.strokeStyle = 'rgba(255,25,85,0.45)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, WIDTH - 2, HEIGHT - 2);

  const safeRef = (ticket.bookingReference || 'TICKET').replace(/[^a-zA-Z0-9_-]/g, '');
  const safeSeat = (ticket.seatLabel || 'Seat').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '');
  const safeCode = ticket.ticketCode ? `_${ticket.ticketCode.replace(/[^a-zA-Z0-9_-]/g, '')}` : '';
  await triggerBlobDownload(canvas, `Ticketer_${safeRef}_${safeSeat}${safeCode}.png`);
}

/**
 * Downloads one shareable PNG e-ticket pass per seat/ticket (great for sending individual
 * passes to friends on WhatsApp).
 */
export async function downloadIndividualPassImages(data: ReceiptImageData): Promise<void> {
  const passes = data.passes || [];
  if (passes.length === 0) {
    await downloadReceiptAsImage(data);
    return;
  }

  for (let i = 0; i < passes.length; i++) {
    const pass = passes[i];
    const b64 = pass.qrBase64 || data.fallbackQrBase64;
    if (!b64) continue;

    await downloadLabeledTicketQrImage({
      qrBase64: b64,
      bookingReference: data.bookingReference,
      eventName: data.eventName,
      eventDate: data.eventDate,
      eventTime: data.eventTime,
      venueName: data.venueName,
      seatLabel: pass.seatLabel,
      section: pass.section,
      ticketCode: pass.ticketCode,
      issuedAt: data.issuedAt || data.paymentDate,
      passIndex: i + 1,
      totalPasses: passes.length,
    });

    // Small pause between sequential downloads so browsers don't block multiple files
    if (i < passes.length - 1) {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
}

const escapeHtml = (value?: string): string =>
  (value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/**
 * Opens a clean, self-contained branded print/PDF view for the e-ticket & receipt
 * (avoids copying raw MUI DOM without stylesheets, which breaks layout and enlarges SVGs).
 */
export function printFormattedReceipt(data: ReceiptImageData): void {
  const printWindow = window.open('', '_blank', 'width=820,height=960');
  if (!printWindow) {
    window.print();
    return;
  }

  const passes = data.passes || [];
  const passCardsHtml =
    passes.length > 0
      ? `
        <div class="section">
          <div class="section-title">Entry Passes &amp; QR Codes (${passes.length})</div>
          <div class="pass-grid ${passes.length === 1 ? 'single' : ''}">
            ${passes
              .map((pass, idx) => {
                const qr = pass.qrBase64 || data.fallbackQrBase64;
                return `
                  <div class="pass-card">
                    <div class="pass-meta">PASS ${idx + 1} OF ${passes.length}</div>
                    <div class="pass-seat">${escapeHtml(pass.seatLabel)}</div>
                    ${pass.section ? `<div class="pass-section">Section: ${escapeHtml(pass.section)}</div>` : ''}
                    ${
                      qr
                        ? `<div class="qr-box"><img src="data:image/png;base64,${qr}" alt="Ticket QR" /></div>`
                        : ''
                    }
                    ${pass.ticketCode ? `<div class="ticket-code">${escapeHtml(pass.ticketCode)}</div>` : ''}
                    <div class="scan-hint">Scan at venue entrance</div>
                  </div>
                `;
              })
              .join('')}
          </div>
        </div>
      `
      : data.fallbackQrBase64 || (data.fallbackLines && data.fallbackLines.length > 0)
        ? `
          <div class="section">
            <div class="section-title">Group Entry Pass &amp; QR Code</div>
            <div class="group-card">
              ${
                data.fallbackQrBase64
                  ? `<div class="qr-box qr-large"><img src="data:image/png;base64,${data.fallbackQrBase64}" alt="Booking QR" /></div>`
                  : ''
              }
              <div class="ticket-code">${escapeHtml(data.bookingReference)}</div>
              ${
                data.fallbackLines && data.fallbackLines.length > 0
                  ? `<div class="roster">${data.fallbackLines
                      .map((line) => `<div class="roster-row">${escapeHtml(line)}</div>`)
                      .join('')}</div>`
                  : ''
              }
            </div>
          </div>
        `
        : '';

  const eventRowsHtml = [
    data.eventName ? `<div class="row"><span>Event</span><strong>${escapeHtml(data.eventName)}</strong></div>` : '',
    data.eventDate ? `<div class="row"><span>Date</span><strong>${escapeHtml(data.eventDate)}</strong></div>` : '',
    data.eventTime ? `<div class="row"><span>Time</span><strong>${escapeHtml(data.eventTime)}</strong></div>` : '',
    data.venueName ? `<div class="row"><span>Venue</span><strong>${escapeHtml(data.venueName)}</strong></div>` : '',
    data.ticketCount != null ? `<div class="row"><span>Tickets</span><strong>${data.ticketCount}</strong></div>` : '',
  ]
    .filter(Boolean)
    .join('');

  const paymentRowsHtml = [
    `<div class="row"><span>Amount Paid</span><strong class="accent">${escapeHtml(data.amountFormatted)}</strong></div>`,
    data.discountFormatted
      ? `<div class="row"><span>${escapeHtml(data.discountLabel || 'Discount')}</span><strong class="discount">${escapeHtml(data.discountFormatted)}</strong></div>`
      : '',
    `<div class="row"><span>Status</span><strong>${escapeHtml(data.paymentStatus || 'PAID')}</strong></div>`,
    data.transactionId
      ? `<div class="row"><span>Transaction ID</span><strong class="mono">${escapeHtml(data.transactionId)}</strong></div>`
      : '',
    data.issuedAt || data.paymentDate
      ? `<div class="row"><span>Issued</span><strong>${escapeHtml(data.issuedAt || data.paymentDate)}</strong></div>`
      : '',
  ]
    .filter(Boolean)
    .join('');

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Ticketer E-Ticket - ${escapeHtml(data.bookingReference)}</title>
  <style>
    @page { size: A4 portrait; margin: 10mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body {
      margin: 0;
      padding: 16px;
      background: #ffffff;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: #ffffff;
    }
    .receipt {
      max-width: 680px;
      margin: 0 auto;
      background: #1b222c;
      border: 1.5px solid rgba(255, 25, 85, 0.45);
      border-radius: 12px;
      overflow: hidden;
    }
    .header {
      background: linear-gradient(135deg, #33101c 0%, #1b222c 70%);
      border-bottom: 3px solid #ff1955;
      padding: 18px 24px 14px;
      text-align: center;
    }
    .brand { font-size: 24px; font-weight: 800; letter-spacing: 7px; color: #ffffff; }
    .subtitle { font-size: 10px; letter-spacing: 2.5px; color: rgba(255,255,255,0.55); text-transform: uppercase; margin-top: 5px; }
    .ref-band {
      padding: 14px 24px;
      text-align: center;
      border-bottom: 1px solid rgba(255,255,255,0.08);
    }
    .status-pill {
      display: inline-block;
      border: 1px solid rgba(102, 187, 106, 0.5);
      background: rgba(102, 187, 106, 0.14);
      color: #7bd88f;
      border-radius: 999px;
      padding: 3px 14px;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 1.4px;
      text-transform: uppercase;
    }
    .ref-label { font-size: 9.5px; letter-spacing: 2px; color: rgba(255,255,255,0.48); text-transform: uppercase; margin-top: 10px; }
    .ref-value { font-family: Consolas, Menlo, monospace; font-size: 22px; font-weight: 800; letter-spacing: 3px; color: #ff1955; margin-top: 2px; }
    .section {
      padding: 14px 24px;
      border-bottom: 1px solid rgba(255,255,255,0.08);
    }
    .section-title {
      font-size: 10px;
      letter-spacing: 1.8px;
      text-transform: uppercase;
      font-weight: 700;
      color: rgba(255,255,255,0.48);
      margin-bottom: 8px;
    }
    .row {
      display: flex;
      justify-content: space-between;
      gap: 16px;
      padding: 5px 0;
      border-bottom: 1px solid rgba(255,255,255,0.06);
      font-size: 12px;
    }
    .row:last-child { border-bottom: none; }
    .row span { color: rgba(255,255,255,0.55); flex-shrink: 0; }
    .row strong { color: #ffffff; text-align: right; word-break: break-word; }
    .row strong.accent { color: #ff1955; font-size: 13.5px; }
    .row strong.discount { color: #4ade80; }
    .row strong.mono { font-family: Consolas, Menlo, monospace; font-size: 11px; }
    .pass-grid {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 12px;
    }
    .pass-grid.single { grid-template-columns: 1fr; max-width: 340px; margin: 0 auto; }
    .pass-card {
      background: #151a22;
      border: 1px solid rgba(255, 25, 85, 0.28);
      border-radius: 10px;
      padding: 12px;
      text-align: center;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .pass-meta { font-size: 9px; letter-spacing: 1.4px; color: #ff6b8f; font-weight: 700; margin-bottom: 4px; }
    .pass-seat { font-size: 15px; font-weight: 800; color: #ffffff; }
    .pass-section { font-size: 11px; color: rgba(255,255,255,0.58); margin-top: 2px; }
    .qr-box {
      display: inline-block;
      background: #ffffff;
      padding: 7px;
      border-radius: 8px;
      margin: 10px 0 8px;
      line-height: 0;
    }
    .qr-box img { width: 116px; height: 116px; display: block; }
    .qr-box.qr-large img { width: 156px; height: 156px; }
    .ticket-code { font-family: Consolas, Menlo, monospace; font-size: 12px; font-weight: 700; color: #fcd0a5; }
    .scan-hint { font-size: 9px; color: rgba(255,255,255,0.45); margin-top: 3px; text-transform: uppercase; letter-spacing: 0.8px; }
    .group-card {
      background: #151a22;
      border: 1px solid rgba(255, 25, 85, 0.28);
      border-radius: 10px;
      padding: 14px;
      text-align: center;
      break-inside: avoid;
    }
    .roster { margin-top: 12px; padding-top: 10px; border-top: 1px solid rgba(255,255,255,0.08); text-align: left; }
    .roster-row { font-size: 11.5px; color: rgba(255,255,255,0.85); padding: 3px 0; }
    .footer {
      background: #151a22;
      padding: 12px 24px;
      text-align: center;
      break-inside: avoid;
    }
    .footer-note { font-size: 10px; color: rgba(255,255,255,0.48); line-height: 1.4; }
    .footer-brand { font-size: 11px; font-weight: 800; letter-spacing: 3px; color: #ff1955; margin-top: 5px; }
    @media print {
      body { padding: 0; }
    }
  </style>
</head>
<body>
  <div class="receipt">
    <div class="header">
      <div class="brand">TICKETER</div>
      <div class="subtitle">Official E-Ticket &middot; Payment Receipt</div>
    </div>
    <div class="ref-band">
      <span class="status-pill">&#10003; ${escapeHtml(data.statusLabel || 'PAYMENT CONFIRMED')}</span>
      <div class="ref-label">Booking Reference</div>
      <div class="ref-value">${escapeHtml(data.bookingReference)}</div>
    </div>
    ${eventRowsHtml ? `<div class="section"><div class="section-title">Event Details</div>${eventRowsHtml}</div>` : ''}
    ${passCardsHtml}
    <div class="section">
      <div class="section-title">Payment Details</div>
      ${paymentRowsHtml}
    </div>
    <div class="footer">
      <div class="footer-note">Present the QR code of each pass at the venue entrance. This e-ticket is your proof of purchase.</div>
      <div class="footer-brand">TICKETER.LK</div>
    </div>
  </div>
  <script>
    window.onload = function() {
      setTimeout(function() { window.print(); }, 250);
    };
  </script>
</body>
</html>`;

  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();
}
