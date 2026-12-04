# Makes a clone of Herdr's main layout calm, once, for harbormaster-main (install.sh step 2;
# it is skipped when main already has Crew with needs: "box", so later edits of the user's
# are never redone). Herdr's Agents and Spaces lists are "sheet-side" blocks with props.part
# "agents" / "spaces". A Crew block is added above each Agents list when the layout has no
# Crew block at all (a fresh clone). Then Herdr's Agents block goes, and a container only if
# the Agents block left it empty; Herdr's own Spaces block stays, moved just after Crew in its
# column, the first one with weight 0.5 and min 90 so Crew keeps the height; the Crew block
# gets the Needs-you box and weight 1.
# Every predicate checks for an object first: layouts hold arrays of numbers too (options'
# radii, terminal_padding), and .content on a number is an error even with ?.
def is_crew: type == "object" and .content.mod? == "harbormaster" and .content.props.role? == "crew";
def is_side($part): type == "object" and .content.mod? == "sheet-side" and .content.props.part? == $part;
def is_agents: is_side("agents");
def is_spaces: is_side("spaces");
def crew_block: {"id": "crew", "type": "block", "size": {"weight": 0.6}, "min": 90,
                 "content": {"mod": "harbormaster", "props": {"role": "crew"}}};
def add_crew:
  if any(.. ; is_crew) then .
  else walk(if type == "object" and (.children? | type) == "array" and any(.children[]; is_agents)
            then .children |= map(if is_agents then (crew_block, .) else . end) else . end)
  end;
# empty when it is Agents, or a container whose children were all Agents (or all such containers)
def strip:
  if is_agents then empty
  elif (.children? | type) == "array" and (.children | length) > 0 then
    (.children |= [.[] | strip]) | if (.children | length) == 0 then empty else . end
  else . end;
# The first Herdr Spaces block goes just after Crew when they share a column (Crew on top).
def move_spaces:
  (first(paths(type == "array" and any(.[]; is_crew) and any(.[]; is_spaces))) // null) as $p
  | if $p == null then . else
      getpath($p) as $c
      | ($c | map(is_spaces) | index(true)) as $si
      | ($c[$si]) as $sp
      | ($c | del(.[$si])) as $rest
      | ($rest | map(is_crew) | index(true)) as $ci
      | setpath($p; $rest[:$ci + 1] + [$sp] + $rest[$ci + 1:])
    end;
# The first Herdr Spaces block shares the column with Crew (weight 1): half of Crew's height.
def size_spaces:
  (first(paths(type == "object" and is_spaces)) // null) as $p
  | if $p == null then . else setpath($p + ["size"]; {"weight": 0.5}) | setpath($p + ["min"]; 90) end;
add_crew
| strip
| size_spaces
| move_spaces
| walk(if type == "object" and is_crew then (.content.props.needs = "box" | .size = {"weight": 1}) else . end)
