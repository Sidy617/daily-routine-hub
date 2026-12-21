export type Status = 'todo' | 'half' | 'done';
export type TaskEffortSize = 'small' | 'medium' | 'large';

export interface Profile {
  id: string;
  name: string;
  username: string;
  colour: string;
  theme: string;
  share_progress: boolean | null;
  photo_url: string | null;
  avatar: string | null;
  focus: string;
  /** A dot on my picture while I have the app open. */
  show_here: boolean;
  team_role?: 'owner' | 'member';
  team_is_personal?: boolean;
}

type NotificationKind = 'post' | 'tag' | 'reply';

export interface AppNotification {
  id: string;
  recipient_id: string;
  actor_id: string;
  post_id: string;
  kind: NotificationKind;
  created_at: string;
  read_at: string | null;
  actor: Pick<Profile, 'id' | 'name' | 'username' | 'colour' | 'photo_url' | 'avatar'> | null;
  post: Pick<Post, 'id' | 'body' | 'kind' | 'parent_id' | 'reply_to_id'> | null;
}

export interface Team {
  id: string;
  name: string;
  created_by: string | null;
  is_personal: boolean;
  weekly_recap_enabled: boolean;
}

export interface Block {
  id: string;
  user_id: string;
  name: string;
  starts: string;
  ends: string;
  position: number;
  tasks: string[];
}

export interface Day {
  id: string;
  user_id: string;
  date: string;
  missed: string;
  fix: string;
  tomorrow: string;
  updated_at: string;
}

export interface DayBlock {
  id: string;
  day_id: string;
  name: string;
  starts: string;
  ends: string;
  position: number;
}

export interface Task {
  id: string;
  day_id: string;
  day_block_id: string;
  text: string;
  status: Status;
  note: string;
  effort_size?: TaskEffortSize | null;
  position: number;
}

export interface DayTotal {
  day_id: string;
  user_id: string;
  date: string;
  updated_at: string;
  total: number;
  done: number;
  half: number;
}

export interface BlockTotal {
  id: string;
  day_id: string;
  user_id: string;
  date: string;
  name: string;
  starts: string;
  position: number;
  total: number;
  done: number;
  half: number;
}

export interface FullDay {
  day: Day;
  blocks: DayBlock[];
  tasks: Task[];
}

/** A line on the team's Board. A reply answers a line; people and topics are its tags. */
export type PostKind = 'aim' | 'learned' | 'cheer' | 'reply';

export interface Post {
  id: string;
  team_id: string;
  user_id: string;
  /** The writer's own day. */
  date: string;
  kind: PostKind;
  body: string;
  parent_id: string | null;
  reply_to_id?: string | null;
  people: string[];
  topics: string[];
  created_at: string;
  edited_at: string | null;
}

export interface Pin {
  id: string;
  post_id: string;
  team_id: string;
  pinned_by: string;
  pinned_at: string;
}

export type ReactionKind = 'clap' | 'on_it' | 'idea';

export interface Reaction {
  id: string;
  post_id: string;
  user_id: string;
  kind: ReactionKind;
}
