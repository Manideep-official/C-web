
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";

// --- CLOUDFLARE R2 CONFIGURATION ---
// Go to Cloudflare Dashboard > R2 > Manage R2 API Tokens
// Create a token with "Object Read & Write" permissions

// REPLACE THESE WITH YOUR CLOUDFLARE CREDENTIALS
const ACCOUNT_ID = "YOUR_CLOUDFLARE_ACCOUNT_ID"; 
const ACCESS_KEY_ID = "YOUR_ACCESS_KEY_ID";
const SECRET_ACCESS_KEY = "YOUR_SECRET_ACCESS_KEY";
const BUCKET_NAME = "certivault-files"; // The name of your bucket

// Go to Bucket Settings > Public Access > Allow Public Access
// Copy the "Public Bucket Domain" (e.g., https://pub-xyz.r2.dev)
const PUBLIC_BUCKET_URL = "https://pub-xxxxxxxxxx.r2.dev"; 

const R2_ENDPOINT = `https://${ACCOUNT_ID}.r2.cloudflarestorage.com`;

// Initialize S3 Client (R2 is S3 compatible)
const r2Client = new S3Client({
  region: "auto",
  endpoint: R2_ENDPOINT,
  credentials: {
    accessKeyId: ACCESS_KEY_ID,
    secretAccessKey: SECRET_ACCESS_KEY,
  },
});

/**
 * Uploads a file to Cloudflare R2
 * @param file The JS File object
 * @param onProgress Callback (percentage: number) => void
 * @returns Promise<{url: string, id: string}>
 */
export const uploadFileToR2 = async (
  file: File, 
  onProgress: (progress: number) => void
): Promise<{ url: string; id: string }> => {

  // Generate a unique file name
  const fileExtension = file.name.split('.').pop();
  const fileId = Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
  const fileName = `${fileId}.${fileExtension}`;

  try {
    // Note: The AWS SDK v3 in browser doesn't support granular progress events easily 
    // without using the specialized Upload lib, so we simulate progress for UX
    onProgress(10);

    const command = new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: fileName,
      Body: file,
      ContentType: file.type,
    });

    onProgress(30);
    
    // Send the upload request
    await r2Client.send(command);

    onProgress(100);

    // Construct the public URL
    const publicUrl = `${PUBLIC_BUCKET_URL}/${fileName}`;

    console.log("%c🎉 Upload Successful to Cloudflare R2", "color: orange; font-weight: bold; font-size: 14px;");
    console.log("File URL:", publicUrl);

    return {
        url: publicUrl,
        id: fileId
    };

  } catch (error: any) {
    console.error("R2 Upload Error:", error);
    // Common CORS error check
    if (error.name === "TypeError" && error.message.includes("Failed to fetch")) {
        throw new Error("CORS Error: Go to Cloudflare R2 Bucket Settings > CORS Policy and allow origins.");
    }
    throw new Error(error.message || "Upload failed");
  }
};
