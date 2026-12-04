import { BadRequestException } from '@nestjs/common';
import type { CloudinaryFile } from '@api/infrastructure/storage/cloudinary.service';
import { ImageUploadController } from '../controllers/image-upload.controller';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const WEBP = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([0, 0, 0, 0]),
  Buffer.from('WEBP'),
]);

const file = (over: Partial<CloudinaryFile> = {}): CloudinaryFile => ({
  mimetype: 'image/jpeg',
  buffer: JPEG,
  size: JPEG.length,
  originalname: 'photo.jpg',
  ...over,
});

describe('ImageUploadController', () => {
  let cloudinary: {
    uploadImage: jest.Mock;
    getOptimizedUrl: jest.Mock;
    getResponsiveUrls: jest.Mock;
  };
  let controller: ImageUploadController;

  beforeEach(() => {
    cloudinary = {
      uploadImage: jest.fn((f: CloudinaryFile) =>
        Promise.resolve({ url: `https://img.test/${f.originalname}` }),
      ),
      getOptimizedUrl: jest.fn().mockReturnValue('https://img.test/o.jpg'),
      getResponsiveUrls: jest.fn().mockReturnValue({ small: 'x' }),
    };
    controller = new ImageUploadController(cloudinary as never);
  });

  describe('uploadImages', () => {
    it.each([
      ['JPEG', 'image/jpeg', JPEG],
      ['PNG', 'image/png', PNG],
      ['WebP', 'image/webp', WEBP],
    ])('uploads a genuine %s', async (_name, mimetype, buffer) => {
      const result = await controller.uploadImages([
        file({ mimetype, buffer, size: buffer.length }),
      ]);

      expect(result).toHaveLength(1);
      expect(cloudinary.uploadImage).toHaveBeenCalledTimes(1);
    });

    it('uploads several images', async () => {
      await controller.uploadImages([
        file({ originalname: 'a.jpg' }),
        file({ originalname: 'b.jpg' }),
      ]);
      expect(cloudinary.uploadImage).toHaveBeenCalledTimes(2);
    });

    it.each([undefined, []])(
      'refuses a request with no files (%j)',
      async (files) => {
        await expect(
          controller.uploadImages(files as unknown as CloudinaryFile[]),
        ).rejects.toThrow(/at least one image/);
      },
    );

    it('refuses more than six images', async () => {
      await expect(
        controller.uploadImages(Array.from({ length: 7 }, () => file())),
      ).rejects.toThrow(/maximum of 6/);
      expect(cloudinary.uploadImage).not.toHaveBeenCalled();
    });

    it('refuses a type that is not an allowed image', async () => {
      await expect(
        controller.uploadImages([file({ mimetype: 'application/pdf' })]),
      ).rejects.toThrow(BadRequestException);
    });

    it('refuses a file whose bytes do not match its declared type (a renamed script)', async () => {
      // Declared as PNG, but the content is a JPEG: the signature check catches a disguised file.
      await expect(
        controller.uploadImages([
          file({ mimetype: 'image/png', buffer: JPEG }),
        ]),
      ).rejects.toThrow(/valid JPEG, PNG, and WebP/);
      await expect(
        controller.uploadImages([
          file({ buffer: Buffer.from('<script>alert(1)</script>') }),
        ]),
      ).rejects.toThrow(BadRequestException);
      expect(cloudinary.uploadImage).not.toHaveBeenCalled();
    });

    it('refuses an image over 5 MB', async () => {
      await expect(
        controller.uploadImages([file({ size: 5 * 1024 * 1024 + 1 })]),
      ).rejects.toThrow(/5 MB or smaller/);
    });

    it('uploads nothing when any one image in the batch is invalid', async () => {
      await expect(
        controller.uploadImages([
          file(),
          file({ buffer: Buffer.from('not an image') }),
        ]),
      ).rejects.toThrow(BadRequestException);
      expect(cloudinary.uploadImage).not.toHaveBeenCalled();
    });
  });

  describe('getOptimizedUrl', () => {
    it('returns the URL for a valid identifier and options', () => {
      const result = controller.getOptimizedUrl({
        publicId: 'products/shoe_1',
        width: 400,
        height: 300,
        crop: 'fill',
        format: 'webp',
        quality: 'auto',
      });

      expect(result).toEqual({ url: 'https://img.test/o.jpg' });
      expect(cloudinary.getOptimizedUrl).toHaveBeenCalledWith(
        'products/shoe_1',
        expect.objectContaining({ width: 400, crop: 'fill' }),
      );
    });

    it.each([
      '../secret',
      'a//b',
      '/leading',
      'trailing/',
      'has space',
      'semi;colon',
      'a'.repeat(256),
      '',
    ])('refuses the identifier %j', (publicId) => {
      expect(() => controller.getOptimizedUrl({ publicId })).toThrow(
        /Invalid image identifier/,
      );
    });

    it.each([0, -5, 2001, 1.5, 'abc'])('refuses the dimension %j', (width) => {
      expect(() =>
        controller.getOptimizedUrl({
          publicId: 'a',
          width: width as unknown as number,
        }),
      ).toThrow(/between 1 and 2000/);
    });

    it('refuses an unsupported crop, format or quality', () => {
      expect(() =>
        controller.getOptimizedUrl({ publicId: 'a', crop: 'evil' }),
      ).toThrow(/crop/);
      expect(() =>
        controller.getOptimizedUrl({ publicId: 'a', format: 'exe' }),
      ).toThrow(/format/);
      expect(() =>
        controller.getOptimizedUrl({ publicId: 'a', quality: '9000' }),
      ).toThrow(/quality/);
    });
  });

  describe('getResponsiveUrls', () => {
    it('returns the responsive set for a valid identifier', () => {
      expect(controller.getResponsiveUrls('products/shoe')).toEqual({
        small: 'x',
      });
    });

    it('refuses an invalid identifier', () => {
      expect(() => controller.getResponsiveUrls('../x')).toThrow(
        BadRequestException,
      );
      expect(cloudinary.getResponsiveUrls).not.toHaveBeenCalled();
    });
  });
});
