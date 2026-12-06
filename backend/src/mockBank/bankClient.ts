import {
  blockCard,
  createDisputeTicket,
  updateCardChannel,
  type BlockCardInput,
  type CreateDisputeTicketInput,
  type UpdateCardChannelInput,
} from "./bankService";
import type { BankWriteResult } from "./types";

export const bankClient = {
  blockCard(input: BlockCardInput): Promise<BankWriteResult> {
    return blockCard(input);
  },
  updateCardChannel(input: UpdateCardChannelInput): Promise<BankWriteResult> {
    return updateCardChannel(input);
  },
  createDisputeTicket(
    input: CreateDisputeTicketInput,
  ): Promise<BankWriteResult> {
    return createDisputeTicket(input);
  },
};

export type { BankWriteResult };
