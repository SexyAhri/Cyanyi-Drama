import { attachSessionCookie, ensureAnonymousUser } from "@/lib/server/auth";
import { decodeInlineMediaUrl } from "@/lib/media/public-media";
import { prisma } from "@/lib/server/prisma";
import { contentTypeForKey, readStoredObject } from "@/lib/storage";

type Context = { params: Promise<{ assetId: string }> };

export async function GET(request: Request, context: Context) {
  const { user, sessionId } = await ensureAnonymousUser();
  const { assetId } = await context.params;
  const asset = await prisma.mediaAsset.findFirst({
    where: { id: assetId, task: { userId: user.id } },
    select: { storageKey: true, url: true, mimeType: true },
  });
  if (!asset)
    return attachSessionCookie(
      Response.json({ message: "媒体资产不存在" }, { status: 404 }),
      sessionId,
    );

  // There is no entity validator here to match an If-Range request against.
  const range = request.headers.has("if-range") ? null : request.headers.get("range");
  if (asset.storageKey) {
    const bytes = await readStoredObject(asset.storageKey).catch(() => null);
    if (bytes)
      return attachSessionCookie(
        mediaResponse(
          range,
          bytes,
          asset.mimeType?.trim() || contentTypeForKey(asset.storageKey),
          asset.storageKey.split(/[\\/]/).pop() || `${assetId}.bin`,
        ),
        sessionId,
      );
  }

  const inline = asset.url ? decodeInlineMediaUrl(asset.url) : null;
  if (inline)
    return attachSessionCookie(
      mediaResponse(
        range,
        inline.bytes,
        asset.mimeType?.trim() || inline.mimeType,
        `${assetId}.${extensionForMimeType(asset.mimeType || inline.mimeType)}`,
      ),
      sessionId,
    );
  if (asset.url?.startsWith("http://") || asset.url?.startsWith("https://"))
    return Response.redirect(asset.url, 307);

  return attachSessionCookie(
    Response.json({ message: "媒体内容不存在" }, { status: 404 }),
    sessionId,
  );
}

function mediaResponse(range: string | null, bytes: Uint8Array, mimeType: string, filename: string) {
  const size = bytes.byteLength;
  // Players use a single open-ended range even for the initial metadata read.
  // Unknown range units and multipart requests fall back to a regular response.
  const match = range?.trim().match(/^bytes=(\d*)-(\d*)$/i);
  const partial = !!(match && (match[1] || match[2]));
  let start = 0;
  let end = size;
  if (match && partial) {
    if (match[1]) {
      start = Number(match[1]);
      if (match[2]) end = Math.min(size, Number(match[2]) + 1);
    } else {
      start = Math.max(0, size - Number(match[2]));
    }
    if (start >= end) {
      return new Response(null, {
        status: 416,
        headers: { "Accept-Ranges": "bytes", "Content-Range": `bytes */${size}`, "Cache-Control": "no-store" },
      });
    }
  }
  const body = bytes.buffer.slice(
    bytes.byteOffset + start,
    bytes.byteOffset + end,
  ) as ArrayBuffer;
  return new Response(body, {
    status: partial ? 206 : 200,
    headers: {
      "Accept-Ranges": "bytes",
      ...(partial ? { "Content-Range": `bytes ${start}-${end - 1}/${size}` } : {}),
      "Cache-Control": "private, max-age=3600",
      "Content-Length": String(end - start),
      "Content-Type": mimeType,
      "Content-Disposition": `inline; filename="${filename.replace(/[^a-zA-Z0-9._-]/g, "_")}"`,
    },
  });
}

function extensionForMimeType(mimeType: string) {
  return {
    "image/gif": "gif",
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "video/mp4": "mp4",
    "video/webm": "webm",
  }[mimeType.toLowerCase().split(";")[0].trim()] || "bin";
}
