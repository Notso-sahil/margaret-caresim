/**
 * Copyright 2024 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import {
  Content,
  GoogleGenAI,
  LiveCallbacks,
  LiveClientToolResponse,
  LiveConnectConfig,
  LiveServerContent,
  LiveServerMessage,
  LiveServerToolCall,
  LiveServerToolCallCancellation,
  Part,
  Session,
} from "@google/genai";

import { EventEmitter } from "eventemitter3";
import { difference } from "lodash";
import { LiveClientOptions, StreamingLog } from "../types";
import { base64ToArrayBuffer } from "./utils";

type ServerTranscriptionPayload = {
  text?: string;
  finished?: boolean;
};

type LiveServerContentWithTranscriptions = LiveServerContent & {
  inputTranscription?: ServerTranscriptionPayload;
  outputTranscription?: ServerTranscriptionPayload;
};

/**
 * Event types that can be emitted by the MultimodalLiveClient.
 * Each event corresponds to a specific message from GenAI or client state change.
 */
export interface LiveClientEventTypes {
  // Emitted when audio data is received
  audio: (data: ArrayBuffer) => void;
  // Emitted when the connection closes
  close: (event: CloseEvent) => void;
  // Emitted when content is received from the server
  content: (data: LiveServerContent) => void;
  // Emitted when an error occurs
  error: (error: ErrorEvent) => void;
  // Emitted when live transcription of the user's microphone audio arrives
  inputTranscription: (text: string, finished?: boolean) => void;
  // Emitted when the server interrupts the current generation
  interrupted: () => void;
  // Emitted for logging events
  log: (log: StreamingLog) => void;
  // Emitted when the connection opens
  open: () => void;
  // Emitted when live transcription of the model's spoken audio arrives
  outputTranscription: (text: string, finished?: boolean) => void;
  // Emitted when the initial setup is complete
  setupcomplete: () => void;
  // Emitted when a tool call is received
  toolcall: (toolCall: LiveServerToolCall) => void;
  // Emitted when a tool call is cancelled
  toolcallcancellation: (
    toolcallCancellation: LiveServerToolCallCancellation
  ) => void;
  // Emitted when the current turn is complete
  turncomplete: () => void;
}

/**
 * An event-emitting class that manages the connection to the Gemini Live
 * WebSocket (`v1beta`) and emits audio, transcription, and tool events.
 */
export class GenAILiveClient extends EventEmitter<LiveClientEventTypes> {
  protected client: GoogleGenAI;

  private _status: "connected" | "disconnected" | "connecting" = "disconnected";
  public get status() {
    return this._status;
  }

  private _session: Session | null = null;
  public get session() {
    return this._session;
  }

  private _model: string | null = null;
  public get model() {
    return this._model;
  }

  protected config: LiveConnectConfig | null = null;

  public getConfig() {
    return { ...this.config };
  }

  constructor(options: LiveClientOptions) {
    super();
    // Always target v1beta by default for gemini-4-live and audio transcriptions
    const normalizedOptions: LiveClientOptions = {
      ...options,
      httpOptions: {
        apiVersion: "v1beta",
        ...(options.httpOptions || {}),
      },
    };
    this.client = new GoogleGenAI(normalizedOptions);
    this.send = this.send.bind(this);
    this.onopen = this.onopen.bind(this);
    this.onerror = this.onerror.bind(this);
    this.onclose = this.onclose.bind(this);
    this.onmessage = this.onmessage.bind(this);
  }

  protected log(type: string, message: StreamingLog["message"]) {
    const log: StreamingLog = {
      date: new Date(),
      type,
      message,
    };
    this.emit("log", log);
  }

  async connect(model: string, config: LiveConnectConfig): Promise<boolean> {
    if (this._status === "connected" || this._status === "connecting") {
      return false;
    }

    // Ensure both input and output audio transcription are enabled by default
    const mergedConfig: LiveConnectConfig = {
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      ...config,
    };

    this._status = "connecting";
    this.config = mergedConfig;
    this._model = model;

    const callbacks: LiveCallbacks = {
      onopen: this.onopen,
      onmessage: this.onmessage,
      onerror: this.onerror,
      onclose: this.onclose,
    };

    try {
      this._session = await this.client.live.connect({
        model,
        config: mergedConfig,
        callbacks,
      });
    } catch (e) {
      console.error("Error connecting to GenAI Live:", e);
      this._status = "disconnected";
      return false;
    }

    this._status = "connected";
    return true;
  }

  public disconnect() {
    if (!this.session) {
      return false;
    }
    this.session?.close();
    this._session = null;
    this._status = "disconnected";

    this.log("client.close", `Disconnected`);
    return true;
  }

  protected onopen() {
    this.log("client.open", "Connected");
    this.emit("open");
  }

  protected onerror(e: ErrorEvent) {
    this.log("server.error", e.message);
    this.emit("error", e);
  }

  protected onclose(e: CloseEvent) {
    this.log(
      `server.close`,
      `disconnected ${e.reason ? `with reason: ${e.reason}` : ``}`
    );
    this.emit("close", e);
  }

  protected async onmessage(message: LiveServerMessage) {
    if (message.setupComplete) {
      this.log("server.send", "setupComplete");
      this.emit("setupcomplete");
      return;
    }
    if (message.toolCall) {
      this.log("server.toolCall", message);
      this.emit("toolcall", message.toolCall);
      return;
    }
    if (message.toolCallCancellation) {
      this.log("server.toolCallCancellation", message);
      this.emit("toolcallcancellation", message.toolCallCancellation);
      return;
    }

    // Handle serverContent including audio, text, and live audio transcriptions
    if (message.serverContent) {
      const serverContent =
        message.serverContent as LiveServerContentWithTranscriptions;

      if (serverContent.inputTranscription?.text) {
        this.emit(
          "inputTranscription",
          serverContent.inputTranscription.text,
          serverContent.inputTranscription.finished
        );
        this.log(
          "server.inputTranscription",
          serverContent.inputTranscription.text
        );
      }

      if (serverContent.outputTranscription?.text) {
        this.emit(
          "outputTranscription",
          serverContent.outputTranscription.text,
          serverContent.outputTranscription.finished
        );
        this.log(
          "server.outputTranscription",
          serverContent.outputTranscription.text
        );
      }

      if ("interrupted" in serverContent && serverContent.interrupted) {
        this.log("server.content", "interrupted");
        this.emit("interrupted");
        return;
      }

      if ("turnComplete" in serverContent && serverContent.turnComplete) {
        this.log("server.content", "turnComplete");
        this.emit("turncomplete");
      }

      if ("modelTurn" in serverContent && serverContent.modelTurn) {
        let parts: Part[] = serverContent.modelTurn?.parts || [];

        // when its audio that is returned for modelTurn
        const audioParts = parts.filter(
          (p) => p.inlineData && p.inlineData.mimeType?.startsWith("audio/pcm")
        );
        const base64s = audioParts.map((p) => p.inlineData?.data);

        // strip the audio parts out of the modelTurn
        const otherParts = difference(parts, audioParts);

        base64s.forEach((b64) => {
          if (b64) {
            const data = base64ToArrayBuffer(b64);
            this.emit("audio", data);
            this.log(`server.audio`, `buffer (${data.byteLength})`);
          }
        });
        if (!otherParts.length) {
          return;
        }

        parts = otherParts;

        const content: { modelTurn: Content } = { modelTurn: { parts } };
        this.emit("content", content);
        this.log(`server.content`, message);
      }
    } else {
      this.log(`server.unmatched`, message);
    }
  }

  /**
   * send realtimeInput, this is base64 chunks of "audio/pcm" and/or "image/jpg"
   */
  sendRealtimeInput(chunks: Array<{ mimeType: string; data: string }>) {
    let hasAudio = false;
    let hasVideo = false;
    for (const ch of chunks) {
      if (ch.mimeType.startsWith("audio/")) {
        // Use the dedicated `audio` field instead of deprecated `mediaChunks`
        this.session?.sendRealtimeInput({ audio: ch });
        hasAudio = true;
      } else {
        this.session?.sendRealtimeInput({ media: ch });
        if (ch.mimeType.includes("image")) {
          hasVideo = true;
        }
      }
      if (hasAudio && hasVideo) {
        break;
      }
    }
    const message =
      hasAudio && hasVideo
        ? "audio + video"
        : hasAudio
        ? "audio"
        : hasVideo
        ? "video"
        : "unknown";
    this.log(`client.realtimeInput`, message);
  }

  /**
   * Signal end of microphone stream (e.g. when user mutes mic) so VAD flushes cleanly.
   */
  sendAudioStreamEnd() {
    this.session?.sendRealtimeInput({ audioStreamEnd: true });
    this.log(`client.realtimeInput`, "audioStreamEnd");
  }

  /**
   * send a response to a function call and provide the id of the functions you are responding to.
   * Supports optional `scheduling` (e.g. "SILENT") by writing the raw payload directly when needed,
   * since @google/genai@0.14.1 drops the `scheduling` field in its built-in serializer.
   */
  sendToolResponse(
    toolResponse: LiveClientToolResponse,
    scheduling?: "SILENT" | "WHEN_IDLE" | "INTERRUPT"
  ) {
    if (
      !toolResponse.functionResponses ||
      !toolResponse.functionResponses.length
    ) {
      return;
    }

    const rawConn = (
      this.session as unknown as {
        conn?: { send?: (data: string) => void };
      } | null
    )?.conn;

    if (scheduling && rawConn && typeof rawConn.send === "function") {
      const payload = {
        toolResponse: {
          functionResponses: toolResponse.functionResponses.map((fr) => ({
            ...fr,
            scheduling,
          })),
        },
      };
      rawConn.send(JSON.stringify(payload));
      this.log(`client.toolResponse.${scheduling}`, toolResponse);
      return;
    }

    this.session?.sendToolResponse({
      functionResponses: toolResponse.functionResponses,
    });
    this.log(`client.toolResponse`, toolResponse);
  }

  /**
   * send normal content parts such as { text }
   */
  send(parts: Part | Part[], turnComplete: boolean = true) {
    this.session?.sendClientContent({ turns: parts, turnComplete });
    this.log(`client.send`, {
      turns: Array.isArray(parts) ? parts : [parts],
      turnComplete,
    });
  }
}
