import { Channel } from "@/api/generated/model";

/** The kinds of outlet, in the trade's words, in the order they are offered. */
export const CHANNELS: { value: Channel; label: string }[] = [
  { value: Channel.general_trade, label: "General trade" },
  { value: Channel.modern_trade, label: "Modern trade" },
  { value: Channel.wholesale, label: "Wholesale" },
  { value: Channel.horeca, label: "Hotels, restaurants and cafes" },
  { value: Channel.distributor, label: "Distributor" },
  { value: Channel.institution, label: "Institution" },
];

export function channelName(channel: Channel): string {
  return CHANNELS.find((one) => one.value === channel)?.label ?? channel;
}
