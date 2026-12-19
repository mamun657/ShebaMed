"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, ImagePlus, Trash2, UserRound, X } from "lucide-react";
import Image from "next/image";
import { Button } from "./ui/button";
import {
  MAX_PROFILE_PICTURE_BYTES,
  MAX_PROFILE_PICTURE_PIXELS,
} from "@/lib/profile-picture-constants";

const allowedTypes: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

function signatureMime(bytes: Uint8Array) {
  if (
    bytes.length >= 8 &&
    [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value)
  )
    return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return "image/jpeg";
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
  )
    return "image/webp";
  return null;
}

async function validateSelection(file: File) {
  if (file.size > MAX_PROFILE_PICTURE_BYTES)
    throw new Error("Choose an image that is 5 MB or smaller.");
  const extension = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
  const signature = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const detectedMime = signatureMime(signature);
  if (
    !detectedMime ||
    allowedTypes[extension] !== detectedMime ||
    file.type !== detectedMime
  )
    throw new Error("Choose a JPG, PNG, or WebP image with a matching file type.");
  let decoded: ImageBitmap;
  try {
    decoded = await createImageBitmap(file);
  } catch {
    throw new Error("This image is damaged or could not be decoded.");
  }
  const { width, height } = decoded;
  decoded.close();
  if (
    width < 1 ||
    height < 1 ||
    width * height > MAX_PROFILE_PICTURE_PIXELS
  )
    throw new Error("This image has unsupported or excessively large dimensions.");
}

export function ProfilePictureManager({
  userName,
  role,
  shebamedId,
  photoUpdatedAt,
  onUpdated,
}: {
  userName: string;
  role: string;
  shebamedId: string;
  photoUpdatedAt?: string | null;
  onUpdated: () => Promise<void>;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  const hasPicture = !!photoUpdatedAt;
  const pictureUrl = "/api/profile/photo?v=" + encodeURIComponent(photoUpdatedAt || "");

  async function selectFile(file?: File) {
    setError("");
    setNotice("");
    setSelectedFile(null);
    setPreviewUrl("");
    if (!file) return;
    try {
      await validateSelection(file);
      setSelectedFile(file);
      setPreviewUrl(URL.createObjectURL(file));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The selected image is invalid.");
    }
  }

  async function upload() {
    if (!selectedFile) return;
    setBusy(true);
    setProgress(0);
    setError("");
    setNotice("");
    try {
      const form = new FormData();
      form.set("file", selectedFile);
      const result = await new Promise<{ cleanupPending?: boolean }>((resolve, reject) => {
        const request = new XMLHttpRequest();
        request.open("POST", "/api/profile/photo");
        request.withCredentials = true;
        request.upload.onprogress = (event) => {
          if (event.lengthComputable)
            setProgress(Math.round((event.loaded / event.total) * 100));
        };
        request.onload = () => {
          let body: { error?: string; cleanupPending?: boolean } = {};
          try {
            body = JSON.parse(request.responseText);
          } catch {
            reject(new Error("The server returned an invalid response."));
            return;
          }
          if (request.status >= 200 && request.status < 300) resolve(body);
          else reject(new Error(body.error || "Profile photo upload failed."));
        };
        request.onerror = () => reject(new Error("Upload interrupted. Check your connection and try again."));
        request.onabort = () => reject(new Error("Upload cancelled."));
        request.send(form);
      });
      setProgress(100);
      await onUpdated();
      setSelectedFile(null);
      setPreviewUrl("");
      setNotice(
        result.cleanupPending
          ? "Profile photo updated. Previous photo cleanup is pending."
          : "Profile photo updated.",
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Profile photo upload failed.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!hasPicture || !window.confirm("Remove your profile photo?")) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/profile/photo", {
        method: "DELETE",
        credentials: "same-origin",
      });
      const result = (await response.json()) as {
        error?: string;
        cleanupPending?: boolean;
      };
      if (!response.ok) throw new Error(result.error || "Profile photo could not be removed.");
      await onUpdated();
      setSelectedFile(null);
      setPreviewUrl("");
      setNotice(
        result.cleanupPending
          ? "Profile photo removed. Previous photo cleanup is pending."
          : "Profile photo removed.",
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Profile photo could not be removed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="profile-picture-card" aria-labelledby="profile-picture-title">
      <div className="profile-picture-identity">
        <div className="profile-picture-preview">
          {previewUrl ? (
            <Image src={previewUrl} alt="Selected profile photo preview" width={512} height={512} unoptimized />
          ) : hasPicture ? (
            <Image src={pictureUrl} alt="" width={512} height={512} unoptimized />
          ) : (
            <UserRound size={38} aria-hidden="true" />
          )}
        </div>
        <div className="profile-picture-copy">
          <h3 id="profile-picture-title">{userName}</h3>
          <p>{role} · {shebamedId}</p>
          <small>Profile photo is optional and visible only to you.</small>
        </div>
      </div>
      <input
        ref={inputRef}
        className="profile-picture-file-input"
        type="file"
        accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
        aria-label="Choose a JPG, PNG, or WebP profile photo"
        disabled={busy}
        onChange={(event) => {
          void selectFile(event.currentTarget.files?.[0]);
          event.currentTarget.value = "";
        }}
      />
      <div className="profile-picture-actions">
        <Button
          type="button"
          variant={hasPicture ? "outline" : "default"}
          size="small"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
        >
          <Camera size={16} />
          {hasPicture ? "Change photo" : "Upload photo"}
        </Button>
        {hasPicture && (
          <Button
            type="button"
            variant="outline"
            size="small"
            disabled={busy}
            onClick={() => void remove()}
          >
            <Trash2 size={16} /> Remove photo
          </Button>
        )}
      </div>
      {selectedFile && (
        <div className="profile-picture-selected">
          <span><ImagePlus size={16} /> {selectedFile.name}</span>
          <Button
            type="button"
            variant="outline"
            size="small"
            disabled={busy}
            onClick={() => {
              setSelectedFile(null);
              setPreviewUrl("");
            }}
          >
            <X size={15} /> Cancel
          </Button>
          <Button type="button" size="small" disabled={busy} onClick={() => void upload()}>
            {busy ? "Uploading…" : "Upload photo"}
          </Button>
        </div>
      )}
      {busy && selectedFile && (
        <progress className="profile-picture-progress" aria-label="Profile photo upload progress" max={100} value={progress} />
      )}
      {error && <p className="error profile-picture-message" role="alert">{error}</p>}
      {notice && <p className="notice profile-picture-message" role="status">{notice}</p>}
    </section>
  );
}
