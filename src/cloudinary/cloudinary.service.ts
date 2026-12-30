import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { v2 as cloudinary, UploadApiResponse } from 'cloudinary';
import { logApiCall } from '../utils/apiLogger';

export type FileInput = Pick<Express.Multer.File, 'buffer' | 'mimetype' | 'originalname'>;

@Injectable()
export class CloudinaryService {
  constructor(config: ConfigService) {
    cloudinary.config({
      cloud_name: config.get<string>('CLOUDINARY_CLOUD_NAME'),
      api_key: config.get<string>('CLOUDINARY_API_KEY'),
      api_secret: config.get<string>('CLOUDINARY_API_SECRET'),
    });
  }

  uploadBuffer(file: FileInput, folder: string): Promise<UploadApiResponse> {
    const isPdf =
      file.mimetype === 'application/pdf' ||
      file.originalname.toLowerCase().endsWith('.pdf');
    const requestPayload = {
      folder,
      mimeType: file.mimetype,
      originalName: file.originalname,
      bytes: file.buffer.length,
      resourceType: isPdf ? 'raw' : 'image',
    };
    const startedAt = Date.now();

    return new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder,
          resource_type: isPdf ? 'raw' : 'image',
          use_filename: true,
          unique_filename: true,
        },
        (error, result) => {
          if (error || !result) {
            const failure = error || new Error('Cloudinary upload failed');
            logApiCall({
              provider: 'CLOUDINARY',
              operation: 'uploadBuffer',
              requestPayload,
              error: failure,
              durationMs: Date.now() - startedAt,
            });
            reject(failure);
            return;
          }
          logApiCall({
            provider: 'CLOUDINARY',
            operation: 'uploadBuffer',
            requestPayload,
            durationMs: Date.now() - startedAt,
          });
          resolve(result);
        },
      );
      stream.end(file.buffer);
    });
  }
}
