export interface Env {
  TOKEN?: string;
  SECRET?: string;
  ADMIN_SECRET?: string;
  WORKER_URL?: string;
}

export type TelegramParseMode = 'HTML' | 'MarkdownV2' | 'Markdown';

export interface TelegramUser {
  id: number;
  is_bot: boolean;
  first_name: string;
  last_name?: string;
  username?: string;
  language_code?: string;
}

export interface TelegramChat {
  id: number;
  type: 'private' | 'group' | 'supergroup' | 'channel';
  title?: string;
  username?: string;
  first_name?: string;
  last_name?: string;
}

export interface TelegramFileBase {
  file_id: string;
  file_unique_id: string;
  file_size?: number;
}

export interface TelegramDocument extends TelegramFileBase {
  file_name?: string;
  mime_type?: string;
}

export interface TelegramPhotoSize extends TelegramFileBase {
  width: number;
  height: number;
}

export interface TelegramAudio extends TelegramFileBase {
  duration: number;
  file_name?: string;
  mime_type?: string;
  title?: string;
}

export interface TelegramVideo extends TelegramFileBase {
  width: number;
  height: number;
  duration: number;
  file_name?: string;
  mime_type?: string;
}

export interface TelegramVoice extends TelegramFileBase {
  duration: number;
  mime_type?: string;
}

export interface TelegramVideoNote extends TelegramFileBase {
  length: number;
  duration: number;
}

export interface TelegramSticker extends TelegramFileBase {
  width: number;
  height: number;
  emoji?: string;
}

export interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: TelegramChat;
  date: number;
  text?: string;
  document?: TelegramDocument;
  photo?: TelegramPhotoSize[];
  audio?: TelegramAudio;
  video?: TelegramVideo;
  voice?: TelegramVoice;
  video_note?: TelegramVideoNote;
  sticker?: TelegramSticker;
  caption?: string;
  reply_to_message?: TelegramMessage;
  [key: string]: unknown;
}

export interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  message?: TelegramMessage;
  inline_message_id?: string;
  chat_instance?: string;
  data?: string;
  game_short_name?: string;
}

export interface TelegramInlineQuery {
  id: string;
  from: TelegramUser;
  query: string;
  offset: string;
  chat_type?: string;
}

export interface TelegramInlineQueryResultArticle {
  type: 'article';
  id: string;
  title: string;
  description?: string;
  input_message_content: {
    message_text: string;
    parse_mode?: TelegramParseMode;
  };
  reply_markup?: TelegramInlineKeyboardMarkup;
}

export interface TelegramBotCommand {
  command: string;
  description: string;
}

export interface TelegramInlineKeyboardButton {
  text: string;
  callback_data?: string;
  url?: string;
}

export interface TelegramInlineKeyboardMarkup {
  inline_keyboard: TelegramInlineKeyboardButton[][];
}

export interface TelegramForceReply {
  force_reply: true;
  input_field_placeholder?: string;
  selective?: boolean;
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  edited_message?: TelegramMessage;
  channel_post?: TelegramMessage;
  edited_channel_post?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
  inline_query?: TelegramInlineQuery;
  [key: string]: unknown;
}

export interface TelegramApiResponse<T = unknown> {
  ok: boolean;
  result?: T;
  description?: string;
  error_code?: number;
}

export interface TelegramFileResult {
  file_id: string;
  file_unique_id: string;
  file_size?: number;
  file_path?: string;
}

export interface VedicSlokAuthor {
  et?: string;
  ht?: string;
  sc?: string;
  hc?: string;
}

export interface VedicSlokResponse {
  _id?: string;
  chapter: number | string;
  verse: number | string;
  slok: string;
  transliteration?: string;
  tej?: VedicSlokAuthor;
  siva?: VedicSlokAuthor;
  purohit?: VedicSlokAuthor;
  chinmay?: VedicSlokAuthor;
  san?: VedicSlokAuthor;
  adi?: VedicSlokAuthor;
  gambir?: VedicSlokAuthor;
  madhav?: VedicSlokAuthor;
  anand?: VedicSlokAuthor;
  rams?: VedicSlokAuthor;
  raman?: VedicSlokAuthor;
  abhinav?: VedicSlokAuthor;
  sankar?: VedicSlokAuthor;
  [key: string]: unknown;
}
