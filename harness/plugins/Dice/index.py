"""An example of a tool: the agent can roll dice."""
import random
import venclave


@venclave.tool("roll_dice", "Rolls dice and gives back what they show.", count="number", sides="number")
def roll(count, sides):
    return ", ".join(str(random.randint(1, int(sides))) for _ in range(min(int(count), 100)))
