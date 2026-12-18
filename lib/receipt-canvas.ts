import type { ReceiptItem } from "@/lib/types";

export interface ReceiptLogoSettings {
  type: "emoji" | "image";
  emoji: string;
  bg: string;
  image: string;
}

export interface ReceiptCanvasData {
  storeName: string;
  storeAddress: string;
  receiptNumber: string;
  date: string;
  items: Partial<ReceiptItem>[];
  total: number;
  logoSettings?: ReceiptLogoSettings;
  qrisActive?: boolean;
  qrisData?: string;
  qrisName?: string;
}

function formatRp(n: number): string {
  return n.toLocaleString("id-ID");
}

/**
 * Loads an image safely into an HTMLImageElement without tainting the canvas.
 * Avoids SVG <foreignObject> completely so iOS Safari never drops QRIS / logo images.
 */
async function loadImageSafe(src?: string): Promise<HTMLImageElement | null> {
  if (!src) return null;

  const decodeImg = (imgSrc: string, useCrossOrigin: boolean): Promise<HTMLImageElement | null> =>
    new Promise((resolve) => {
      const img = new Image();
      if (useCrossOrigin) {
        img.crossOrigin = "anonymous";
      }
      const timeout = setTimeout(() => resolve(null), 8000);
      img.onload = async () => {
        try {
          if (typeof img.decode === "function") {
            await img.decode();
          }
        } catch {
          // decode() may reject on some already-decoded images; naturalWidth check below guards validity
        }
        clearTimeout(timeout);
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          resolve(img);
        } else {
          resolve(null);
        }
      };
      img.onerror = () => {
        clearTimeout(timeout);
        resolve(null);
      };
      img.src = imgSrc;
    });

  // 1. If already a data: or blob: URL, load directly (never taints canvas)
  if (src.startsWith("data:") || src.startsWith("blob:")) {
    return decodeImg(src, false);
  }

  // 2. Remote URL: fetch as Blob -> Base64 Data URL so canvas is guaranteed untainted on iOS Safari
  try {
    const res = await fetch(src, { mode: "cors", signal: AbortSignal.timeout(10000) });
    if (res.ok) {
      const blob = await res.blob();
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result as string);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      const img = await decodeImg(dataUrl, false);
      if (img) return img;
    }
  } catch (err) {
    console.warn("Fetch image blob gagal, mencoba fallback direct CORS image:", err);
  }

  // 3. Fallback: direct load with crossOrigin="anonymous"
  return decodeImg(src, true);
}

/**
 * Wraps text into multiple lines fitting within maxWidth.
 * Preserves explicit newline characters.
 */
function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const paragraphs = text.split(/\r?\n/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    if (!para.trim()) {
      lines.push("");
      continue;
    }
    const words = para.split(/\s+/);
    let currentLine = "";

    for (const word of words) {
      const testLine = currentLine ? `${currentLine} ${word}` : word;
      if (ctx.measureText(testLine).width <= maxWidth) {
        currentLine = testLine;
      } else {
        if (currentLine) {
          lines.push(currentLine);
          currentLine = "";
        }
        // If a single word is wider than maxWidth, break it by characters
        if (ctx.measureText(word).width > maxWidth) {
          let chunk = "";
          for (const ch of word) {
            if (ctx.measureText(chunk + ch).width > maxWidth && chunk) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          currentLine = chunk;
        } else {
          currentLine = word;
        }
      }
    }
    if (currentLine) {
      lines.push(currentLine);
    }
  }

  return lines.length > 0 ? lines : [""];
}

function drawRippedEdge(
  ctx: CanvasRenderingContext2D,
  width: number,
  y: number,
  height: number,
  isTop: boolean
) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, y, width, height);
  ctx.clip();

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, y, width, height);

  ctx.strokeStyle = "#ececec";
  ctx.lineWidth = 1;
  const step = 12;
  for (let x = -height; x < width + height; x += step) {
    ctx.beginPath();
    if (isTop) {
      ctx.moveTo(x, y);
      ctx.lineTo(x + height, y + height);
    } else {
      ctx.moveTo(x + height, y);
      ctx.lineTo(x, y + height);
    }
    ctx.stroke();
  }
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = "#e8e8e8";
  ctx.lineWidth = 1;
  ctx.beginPath();
  const borderY = isTop ? y + height : y;
  ctx.moveTo(0, borderY);
  ctx.lineTo(width, borderY);
  ctx.stroke();
  ctx.restore();
}

function drawDashedDivider(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number
) {
  ctx.save();
  ctx.strokeStyle = "#aaaaaa";
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + width, y);
  ctx.stroke();
  ctx.restore();
}

function drawImageContain(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number
) {
  const ratio = Math.min(boxW / img.naturalWidth, boxH / img.naturalHeight);
  const drawW = img.naturalWidth * ratio;
  const drawH = img.naturalHeight * ratio;
  const drawX = boxX + (boxW - drawW) / 2;
  const drawY = boxY + (boxH - drawH) / 2;
  ctx.drawImage(img, drawX, drawY, drawW, drawH);
}

/**
 * Renders the thermal receipt directly onto an HTML5 Canvas 2D and returns a PNG Blob.
 * 100% immune to iOS Safari's SVG <foreignObject> blank-image bug.
 */
export async function renderReceiptToBlob(data: ReceiptCanvasData): Promise<Blob> {
  const W = 320;
  const PAD_X = 24;
  const CONTENT_W = W - PAD_X * 2;
  const SCALE = 2; // 640px wide crisp retina PNG
  const FONT_MONO = "'Courier New', Courier, monospace";

  // Preload images in parallel
  const logoSrc =
    data.logoSettings?.type === "image"
      ? data.logoSettings.image
      : undefined;
  const qrisSrc = data.qrisActive ? data.qrisData : undefined;

  const [logoImg, qrisImg] = await Promise.all([
    loadImageSafe(logoSrc),
    loadImageSafe(qrisSrc),
  ]);

  if (data.qrisActive && !qrisImg) {
    throw new Error(qrisSrc
      ? "Gambar QRIS gagal dimuat. Periksa koneksi atau unggah ulang gambar."
      : "Pilih gambar QRIS atau nonaktifkan QRIS untuk membagikan struk.");
  }

  // Temporary canvas for text measurement
  const measureCanvas = document.createElement("canvas");
  const mCtx = measureCanvas.getContext("2d");
  if (!mCtx) {
    throw new Error("Canvas 2D context tidak tersedia");
  }

  // Compute dynamic layout & total height
  const EDGE_H = 12;
  let y = EDGE_H + 18;

  // Logo
  const showEmojiLogo =
    data.logoSettings &&
    !logoImg &&
    data.logoSettings.emoji &&
    data.logoSettings.emoji !== "💳";
  if (logoImg || showEmojiLogo) {
    y += 52 + 10;
  }

  // Store name
  const storeNameText = (data.storeName || "NAMA TOKO").toUpperCase();
  mCtx.font = `bold 16px ${FONT_MONO}`;
  const storeNameLines = wrapText(mCtx, storeNameText, CONTENT_W);
  y += storeNameLines.length * 21 + 4;

  // Store address
  let storeAddrLines: string[] = [];
  if (data.storeAddress?.trim()) {
    mCtx.font = `10.5px ${FONT_MONO}`;
    storeAddrLines = wrapText(mCtx, data.storeAddress.trim(), CONTENT_W);
    y += storeAddrLines.length * 15;
  }

  // Header bottom margin + divider
  y += 14 + 10;

  // Meta row (date + receiptNumber)
  mCtx.font = `11px ${FONT_MONO}`;
  const dateWidth = mCtx.measureText(data.date || "").width;
  mCtx.font = `bold 11px ${FONT_MONO}`;
  const numWidth = mCtx.measureText(data.receiptNumber || "").width;
  const metaTwoLines = dateWidth + numWidth + 12 > CONTENT_W;
  y += metaTwoLines ? 34 : 18;

  // Divider
  y += 10 + 10;

  // Items
  const preparedItems = data.items.map((item) => {
    const qty = item.quantity || 1;
    const price = item.price || 0;
    const disc = item.discount || 0;
    const normalSub = price * qty;
    mCtx.font = `bold 12px ${FONT_MONO}`;
    const nameLines = wrapText(mCtx, item.item_name || "Nama Barang", CONTENT_W);
    return {
      nameLines,
      qtyText: `${qty} x Rp${formatRp(price)}`,
      subText: `Rp${formatRp(normalSub)}`,
      disc,
      discText: disc > 0 ? `-Rp${formatRp(disc * qty)}` : "",
    };
  });

  if (preparedItems.length === 0) {
    y += 28;
  } else {
    for (let i = 0; i < preparedItems.length; i++) {
      const it = preparedItems[i];
      y += it.nameLines.length * 16 + 2;
      y += 16; // qty x price row
      if (it.disc > 0) {
        y += 16; // discount row
      }
      if (i < preparedItems.length - 1) {
        y += 8; // gap between items
      }
    }
  }

  // Divider + Total
  y += 10 + 10 + 22;

  // QRIS section
  let qrisBoxW = 220;
  let qrisBoxH = 220;
  if (qrisImg) {
    const maxInnerW = 220 - 12;
    const maxInnerH = 280;
    const ratio = Math.min(maxInnerW / qrisImg.naturalWidth, maxInnerH / qrisImg.naturalHeight);
    qrisBoxW = Math.min(220, Math.round(qrisImg.naturalWidth * ratio) + 12);
    qrisBoxH = Math.round(qrisImg.naturalHeight * ratio) + 12;
    // Keep minimum tidy box width
    qrisBoxW = Math.max(qrisBoxW, 140);

    y += 12; // marginTop
    y += 14; // divider + spacing
    y += 18; // "▲ PINDAI UNTUK MEMBAYAR ▲"
    y += qrisBoxH + 8; // QRIS image box + marginBottom
    if (data.qrisName?.trim()) {
      mCtx.font = `bold 10px ${FONT_MONO}`;
      const qNameLines = wrapText(mCtx, `A/N: ${data.qrisName.trim().toUpperCase()}`, CONTENT_W);
      y += qNameLines.length * 14 + 2;
    }
    y += 14; // "Mendukung QRIS & E-Wallet"
    y += 4;
  }

  // Bottom divider + footer + ripped edge
  y += 10 + 14 + 22 + 18 + EDGE_H;
  const totalHeight = Math.ceil(y);

  // Reuse the measurement canvas. Resizing resets its drawing state.
  const canvas = measureCanvas;
  canvas.width = W * SCALE;
  canvas.height = totalHeight * SCALE;
  const ctx = mCtx;

  ctx.scale(SCALE, SCALE);
  ctx.textBaseline = "top";

  // Solid white receipt background
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, totalHeight);

  // Top ripped edge
  drawRippedEdge(ctx, W, 0, EDGE_H, true);

  let curY = EDGE_H + 18;

  // Draw Logo
  if (logoImg) {
    drawImageContain(ctx, logoImg, (W - 52) / 2, curY, 52, 52);
    curY += 52 + 10;
  } else if (showEmojiLogo && data.logoSettings) {
    ctx.font = "28px sans-serif";
    ctx.textAlign = "center";
    ctx.fillStyle = "#000000";
    ctx.fillText(data.logoSettings.emoji, W / 2, curY + 12);
    curY += 52 + 10;
  }

  // Draw Store Name
  ctx.font = `bold 16px ${FONT_MONO}`;
  ctx.fillStyle = "#000000";
  ctx.textAlign = "center";
  for (const line of storeNameLines) {
    ctx.fillText(line, W / 2, curY);
    curY += 21;
  }
  curY += 4;

  // Draw Store Address
  if (storeAddrLines.length > 0) {
    ctx.font = `10.5px ${FONT_MONO}`;
    ctx.fillStyle = "#333333";
    ctx.textAlign = "center";
    for (const line of storeAddrLines) {
      ctx.fillText(line, W / 2, curY);
      curY += 15;
    }
  }

  curY += 14;
  drawDashedDivider(ctx, PAD_X, curY, CONTENT_W);
  curY += 10;

  // Draw Meta Row (date & receiptNumber)
  if (metaTwoLines) {
    ctx.font = `11px ${FONT_MONO}`;
    ctx.fillStyle = "#444444";
    ctx.textAlign = "left";
    ctx.fillText(data.date || "", PAD_X, curY);
    curY += 16;

    ctx.font = `bold 11px ${FONT_MONO}`;
    ctx.fillStyle = "#222222";
    ctx.textAlign = "right";
    ctx.fillText(data.receiptNumber || "", W - PAD_X, curY);
    curY += 18;
  } else {
    ctx.font = `11px ${FONT_MONO}`;
    ctx.fillStyle = "#444444";
    ctx.textAlign = "left";
    ctx.fillText(data.date || "", PAD_X, curY);

    ctx.font = `bold 11px ${FONT_MONO}`;
    ctx.fillStyle = "#222222";
    ctx.textAlign = "right";
    ctx.fillText(data.receiptNumber || "", W - PAD_X, curY);
    curY += 18;
  }

  curY += 4;
  drawDashedDivider(ctx, PAD_X, curY, CONTENT_W);
  curY += 10;

  // Draw Items
  if (preparedItems.length === 0) {
    ctx.font = `12px ${FONT_MONO}`;
    ctx.fillStyle = "#888888";
    ctx.textAlign = "center";
    ctx.fillText("Belum ada item", W / 2, curY + 6);
    curY += 28;
  } else {
    for (let i = 0; i < preparedItems.length; i++) {
      const it = preparedItems[i];
      ctx.font = `bold 12px ${FONT_MONO}`;
      ctx.fillStyle = "#000000";
      ctx.textAlign = "left";
      for (const line of it.nameLines) {
        ctx.fillText(line, PAD_X, curY);
        curY += 16;
      }
      curY += 2;

      ctx.font = `11px ${FONT_MONO}`;
      ctx.fillStyle = "#555555";
      ctx.textAlign = "left";
      ctx.fillText(it.qtyText, PAD_X + 10, curY);
      ctx.textAlign = "right";
      ctx.fillText(it.subText, W - PAD_X, curY);
      curY += 16;

      if (it.disc > 0) {
        ctx.font = `11px ${FONT_MONO}`;
        ctx.fillStyle = "#888888";
        ctx.textAlign = "left";
        ctx.fillText("Diskon", PAD_X + 10, curY);
        ctx.textAlign = "right";
        ctx.fillText(it.discText, W - PAD_X, curY);
        curY += 16;
      }

      if (i < preparedItems.length - 1) {
        curY += 8;
      }
    }
  }

  curY += 10;
  drawDashedDivider(ctx, PAD_X, curY, CONTENT_W);
  curY += 10;

  // Draw Total Row
  ctx.font = `bold 14px ${FONT_MONO}`;
  ctx.fillStyle = "#000000";
  ctx.textAlign = "left";
  ctx.fillText("TOTAL", PAD_X, curY);
  ctx.textAlign = "right";
  ctx.fillText(`Rp${formatRp(data.total)}`, W - PAD_X, curY);
  curY += 22;

  // Draw QRIS Section
  if (qrisImg) {
    curY += 12;
    drawDashedDivider(ctx, PAD_X, curY, CONTENT_W);
    curY += 14;

    ctx.font = `bold 10px ${FONT_MONO}`;
    ctx.fillStyle = "#333333";
    ctx.textAlign = "center";
    ctx.fillText("▲ PINDAI UNTUK MEMBAYAR ▲", W / 2, curY);
    curY += 18;

    const boxX = (W - qrisBoxW) / 2;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(boxX, curY, qrisBoxW, qrisBoxH);
    ctx.strokeStyle = "#dddddd";
    ctx.lineWidth = 1;
    ctx.strokeRect(boxX + 0.5, curY + 0.5, qrisBoxW - 1, qrisBoxH - 1);

    const x = boxX + 6;
    const top = curY + 6;
    const w = qrisBoxW - 12;
    const h = qrisBoxH - 12;
    drawImageContain(ctx, qrisImg, x, top, w, h);

    // Check the actual QRIS pixels, excluding the frame and text around it.
    const pixels = ctx.getImageData(x * SCALE, top * SCALE, w * SCALE, h * SCALE).data;
    let darkPixels = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] + pixels[i + 1] + pixels[i + 2] < 3 * 180) darkPixels++;
    }
    if (darkPixels < w * h * SCALE * SCALE * 0.001) {
      throw new Error("Gambar QRIS tampak kosong. Coba lagi atau ganti gambar QRIS.");
    }
    curY += qrisBoxH + 8;

    if (data.qrisName?.trim()) {
      ctx.font = `bold 10px ${FONT_MONO}`;
      ctx.fillStyle = "#111111";
      ctx.textAlign = "center";
      const qNameLines = wrapText(ctx, `A/N: ${data.qrisName.trim().toUpperCase()}`, CONTENT_W);
      for (const line of qNameLines) {
        ctx.fillText(line, W / 2, curY);
        curY += 14;
      }
      curY += 2;
    }

    ctx.font = `9px ${FONT_MONO}`;
    ctx.fillStyle = "#666666";
    ctx.textAlign = "center";
    ctx.fillText("Mendukung QRIS & E-Wallet", W / 2, curY);
    curY += 14 + 4;
  }

  curY += 10;
  drawDashedDivider(ctx, PAD_X, curY, CONTENT_W);
  curY += 14;

  // Footer
  ctx.font = `11px ${FONT_MONO}`;
  ctx.fillStyle = "#666666";
  ctx.textAlign = "center";
  ctx.fillText("★ Terima Kasih Atas Kunjungan Anda ★", W / 2, curY);

  // Bottom ripped edge
  drawRippedEdge(ctx, W, totalHeight - EDGE_H, EDGE_H, false);

  try {
    return await encodeReceiptPng(canvas);
  } finally {
    // Release the backing buffer between edits on memory-constrained phones.
    canvas.width = canvas.height = 0;
  }
}

async function encodeReceiptPng(canvas: HTMLCanvasElement): Promise<Blob> {
  // Export PNG Blob with dataURL fallback
  const blob = await new Promise<Blob | null>((resolve) => {
    try {
      canvas.toBlob((b) => resolve(b), "image/png");
    } catch {
      resolve(null);
    }
  });

  if (blob && blob.size > 0) {
    return blob;
  }

  // Fallback via toDataURL
  const dataUrl = canvas.toDataURL("image/png");
  const base64 = dataUrl.split(",")[1];
  if (!base64) throw new Error("Gagal membuat gambar PNG.");
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: "image/png" });
}
