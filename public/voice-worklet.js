// Hands microphone samples to the page in blocks of 1024 (about 20 ms).
class Capture extends AudioWorkletProcessor {
	constructor() {
		super();
		this.block = new Float32Array(1024);
		this.at = 0;
	}
	process(inputs) {
		const input = inputs[0] && inputs[0][0];
		if (!input) return true;
		for (let i = 0; i < input.length; i++) {
			this.block[this.at++] = input[i];
			if (this.at === this.block.length) {
				this.port.postMessage(this.block.slice());
				this.at = 0;
			}
		}
		return true;
	}
}
registerProcessor("pi-deck-capture", Capture);
