import { symbologyFromLabel, type Symbology } from '$lib/shared/gtin';
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

export interface DecodedCode {
	raw: string;
	symbology: Symbology;
}

const FORMATS = ['EAN-13', 'EAN-8', 'UPC-A', 'UPC-E'] as const;

type ReadBarcodes = typeof import('zxing-wasm/reader').readBarcodes;

let loading: Promise<ReadBarcodes> | null = null;

export function loadDecoder(): Promise<ReadBarcodes> {
	loading ??= (async () => {
		const reader = await import('zxing-wasm/reader');
		// Without this the library fetches its WebAssembly from jsDelivr.
		reader.prepareZXingModule({
			overrides: { locateFile: (path: string) => (path.endsWith('.wasm') ? wasmUrl : path) },
			fireImmediately: true
		});
		return reader.readBarcodes;
	})();
	return loading;
}

/**
 * Read one frame. Returns null when the frame holds nothing this app accepts,
 * including a QR code or a retailer's own label.
 */
export async function decodeFrame(image: ImageData): Promise<DecodedCode | null> {
	const readBarcodes = await loadDecoder();
	const results = await readBarcodes(image, {
		formats: [...FORMATS],
		// Prefer skipping a frame to slowing the viewfinder.
		maxNumberOfSymbols: 1,
		tryHarder: false,
		tryRotate: true,
		tryInvert: false
	});
	for (const result of results) {
		if (!result.isValid || !result.text) continue;
		const symbology = symbologyFromLabel(result.format, result.text);
		if (symbology) return { raw: result.text, symbology };
	}
	return null;
}
