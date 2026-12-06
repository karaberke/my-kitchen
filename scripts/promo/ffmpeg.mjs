import { spawnSync } from 'node:child_process';

const LOUDNESS_FILTER = 'loudnorm=I=-23:TP=-3:LRA=7';

export function run(command, args, { captureStderr = false } = {}) {
	const result = spawnSync(command, args, {
		encoding: 'utf8',
		maxBuffer: 16 * 1024 * 1024,
		windowsHide: true
	});
	if (result.error || result.status !== 0) {
		throw new Error(
			`${command} failed: ${result.error?.message ?? result.stderr?.slice(-4000) ?? result.status}`
		);
	}
	return (captureStderr ? result.stderr : result.stdout).trim();
}

export function loudnessReport(output) {
	return JSON.parse(output.slice(output.lastIndexOf('{'), output.lastIndexOf('}') + 1));
}

export function probe(path) {
	return JSON.parse(
		run('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', path])
	);
}

export function mixScore({ video, audio, duration, output }) {
	const measuredAudio = loudnessReport(
		run(
			'ffmpeg',
			[
				'-hide_banner',
				'-i',
				audio,
				'-af',
				`${LOUDNESS_FILTER}:print_format=json`,
				'-f',
				'null',
				'-'
			],
			{ captureStderr: true }
		)
	);
	return loudnessReport(
		run(
			'ffmpeg',
			[
				'-hide_banner',
				'-y',
				'-i',
				video,
				'-i',
				audio,
				'-map',
				'0:v:0',
				'-map',
				'1:a:0',
				'-c:v',
				'copy',
				'-c:a',
				'aac',
				'-af',
				`${LOUDNESS_FILTER}:measured_I=${measuredAudio.input_i}:measured_LRA=${measuredAudio.input_lra}:measured_TP=${measuredAudio.input_tp}:measured_thresh=${measuredAudio.input_thresh}:offset=${measuredAudio.target_offset}:linear=true:print_format=json`,
				'-b:a',
				'160k',
				'-ar',
				'48000',
				'-t',
				String(duration),
				'-movflags',
				'+faststart',
				'-map_metadata',
				'-1',
				output
			],
			{ captureStderr: true }
		)
	);
}
