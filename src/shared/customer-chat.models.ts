export interface CustomerChatMessage {
  id: string;
  text: string;
  sender: 'client' | 'manager';
  status: 'sending' | 'sent' | 'rejected' | 'uncertain' | 'received';
  createdAt: string;
  attachment?: {name: string};
  attachments?: {id: string; name: string}[];
  attachmentsPending?: boolean;
}
