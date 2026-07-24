import {
    BarcodeFormat,
    BarcodeScanner,
    LensFacing
} from '@capacitor-mlkit/barcode-scanning';

export const mealBarcodeScanner = BarcodeScanner;
export const mealBarcodeBackLens = LensFacing.Back;
export const mealBarcodeNativeFormats = [
    BarcodeFormat.Ean13,
    BarcodeFormat.Ean8,
    BarcodeFormat.UpcA,
    BarcodeFormat.UpcE,
    BarcodeFormat.Code128
];
